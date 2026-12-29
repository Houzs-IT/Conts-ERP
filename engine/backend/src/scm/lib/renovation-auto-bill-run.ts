/* Invoices the paid instalments of the contracts it is given (the rule is lib/renovation-auto-bill), each the way the Bill
   button does: one transaction, then its journal, then what the customer already paid. An invoice whose journal is
   refused stops that contract, now and at every later look until it is in the books (billNextPaidStage), so the next one
   never books ahead of it; Self-check lists it to post again. */

import type { RetryingSql } from '../../db/retryingSql';
import { inRenoTx, RenoError } from './renovation-db';
import type { RenoActor } from './renovation-quotation';
import { billNextPaidStage } from './renovation-auto-bill';
import { postSiRevenue } from './post-si-revenue';
import { settleNewBill } from './settle-new-bill';

/** Who the History and the invoice name when nobody pressed anything (scm/shared/audit-author reads "System" as a machine). */
export const SYSTEM_BILLER = 'System (paid in full)';

export interface IssuedInvoice {
  soDocNo: string; seq: number; label: string; invoiceNumber: string; amountSen: number; invoiceDate: string;
  /** Why its journal did not post; null when it did. */
  notPosted: string | null;
}

export interface AutoBillRun {
  issued: IssuedInvoice[];
  /** Contracts that stopped on an error, or (`noTime`) were not finished in the time given. */
  left: Array<{ soDocNo: string; reason: string; noTime: boolean }>;
}

export interface AutoBillDeps { sql: Pick<RetryingSql, 'begin'>; sb: Parameters<typeof postSiRevenue>[0] }

interface AutoBillAsk {
  actor: RenoActor;
  soDocNos: readonly string[];
  /** Somebody pressed Issue on Self-check: the company's switch is not asked (billNextPaidStage). */
  person?: boolean;
  /** Start no other invoice after this long. */
  startWithinMs?: number;
}

/* More instalments than any contract has: a loop that cannot end is a bug, not a contract. */
const MAX_STAGES = 30;

/** Never throws: what was not billed is in `left`, and stays on Finance's To do. */
export async function billPaidStages(deps: AutoBillDeps, ask: AutoBillAsk): Promise<AutoBillRun> {
  const run: AutoBillRun = { issued: [], left: [] };
  const until = Date.now() + (ask.startWithinMs ?? Number.POSITIVE_INFINITY);
  for (const soDocNo of new Set(ask.soDocNos)) {
    if (Date.now() > until) { run.left.push({ soDocNo, reason: 'Not reached yet.', noTime: true }); continue; }
    try {
      const stop = await billContract(deps, ask, soDocNo, until, run.issued);
      if (stop) run.left.push({ soDocNo, ...stop });
    } catch (err) {
      if (!(err instanceof RenoError)) console.error('[renovation-auto-bill] not billed:', soDocNo, err);
      run.left.push({ soDocNo, reason: err instanceof RenoError ? err.message : 'It could not be invoiced just now.', noTime: false });
    }
  }
  return run;
}

async function billContract({ sql, sb }: AutoBillDeps, ask: AutoBillAsk, soDocNo: string, until: number, issued: IssuedInvoice[]): Promise<{ reason: string; noTime: boolean } | null> {
  for (let n = 0; n < MAX_STAGES; n += 1) {
    if (n > 0 && Date.now() > until) return { reason: 'Its next instalment was not reached yet.', noTime: true };
    const billed = await inRenoTx(sql, (db) => billNextPaidStage(db, ask.actor, soDocNo, { person: ask.person }));
    if (!billed) return null;
    const { kind, invoiceNumber, salesInvoiceId, amountSen } = billed.result;
    if (kind !== 'INVOICE' || !invoiceNumber || !salesInvoiceId) continue;
    const notPosted = await postReason(sb, invoiceNumber);
    await settleNewBill(sb, salesInvoiceId, ask.actor.staffId);
    issued.push({ soDocNo, seq: billed.seq, label: billed.label, invoiceNumber, amountSen, invoiceDate: billed.invoiceDate, notPosted });
    if (notPosted) return { reason: `${invoiceNumber} is issued but not in the books yet: ${notPosted}`, noTime: false };
  }
  return { reason: 'It has more instalments than expected.', noTime: false };
}

async function postReason(sb: AutoBillDeps['sb'], invoiceNumber: string): Promise<string | null> {
  try {
    const r = await postSiRevenue(sb, invoiceNumber);
    return r.ok ? null : r.reason ?? r.status;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}
