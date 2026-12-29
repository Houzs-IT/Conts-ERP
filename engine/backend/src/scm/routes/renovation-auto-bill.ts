/* When the system invoices a renovation instalment that is paid in full (owner, 29 Dec 2026; the rule is
   lib/renovation-auto-bill). Nothing here runs on a clock: a contract is looked at when its money has just been confirmed or
   its terms have just changed, and only that contract. Whatever is not billed then stays on Finance's To do and on
   Self-check, where a person issues it.

   - Money: acc/receipts notes every receipt a request turns formal. Official receipts' own confirm waits for the invoice, to
     name it, but not for long; every other confirm (bank reconciliation, card settlement) answers first and the invoice
     follows.
   - Terms: the contract is signed, its schedule or its sum changes (routes/renovation, routes/renovation-new-order).

   Never fails the request it follows. */

import type { Context, Next } from 'hono';
import type { Env, Variables } from '../env';
import { SCM_SYSTEM_STAFF_ID } from '../middleware/auth';
import { activeCompanyId, companyDocPrefix } from '../lib/companyScope';
import { renoDbOf, sqlFor, type RenoDb } from '../lib/renovation-db';
import type { RetryingSql } from '../../db/retryingSql';
import type { RenoActor } from '../lib/renovation-quotation';
import { billPaidStages, SYSTEM_BILLER, type IssuedInvoice } from '../lib/renovation-auto-bill-run';
import { takeNewlyConfirmed } from '../../acc/newly-confirmed';
import { linkReceiptInvoiceBestEffort } from '../../acc/receipt-invoice';

type C = Context<{ Bindings: Env; Variables: Variables }>;

/* No other invoice is started after this long: a screen waiting for the answer gives up, and work left behind the answer is
   ended, 30 seconds after it began. */
const START_WITHIN_MS = 15_000;

/* How long Official receipts' confirm waits to name the invoice. The money is confirmed by then, so past this it says so and
   the invoice follows. */
const ANSWER_WITHIN_MS = 10_000;

const systemActor = (c: C): RenoActor => ({
  name: SYSTEM_BILLER, staffId: SCM_SYSTEM_STAFF_ID, userId: null, companyId: activeCompanyId(c) ?? 1, docPrefix: companyDocPrefix(c),
});

/** The company's switch, read without a database connection of its own: most confirms have nothing to invoice. Off where
    migration 0572 has not run, and where it cannot be read. */
async function switchedOn(c: C): Promise<boolean> {
  try {
    const { data, error } = await c.get('supabase').from('acc_company_settings').select('reno_auto_bill').eq('company_id', systemActor(c).companyId).maybeSingle();
    return !error && (data as { reno_auto_bill?: boolean | null } | null)?.reno_auto_bill === true;
  } catch (err) {
    console.error('[renovation-auto-bill] the switch could not be read:', err);
    return false;
  }
}

interface ReceiptOfContract { receipt_id: number; so_doc_no: string; payment_source: string; payment_id: string }

/** The renovation contracts these receipts are for, in the order the receipts are given, whether the money was taken on the
    order or on its invoice. */
const contractsOfReceipts = (db: RenoDb, companyId: number, receiptIds: readonly number[]): Promise<ReceiptOfContract[]> => db.q(
  `select r.id as receipt_id, k.so_doc_no, r.payment_source, r.payment_id
     from jsonb_array_elements_text($2::text::jsonb) with ordinality as asked(id, n)
     join scm.acc_official_receipts r on r.id = asked.id::bigint and r.company_id = $1
     left join scm.mfg_sales_order_payments p on r.payment_source = 'SOPAY' and p.id::text = r.payment_id
     left join scm.sales_invoice_payments sp on r.payment_source = 'SIPAY' and sp.id::text = r.payment_id
     left join scm.sales_invoices si on si.id = sp.sales_invoice_id
     join scm.reno_so_contracts k on k.so_doc_no = coalesce(p.so_doc_no, si.so_doc_no)
    order by asked.n`,
  [companyId, JSON.stringify(receiptIds)],
);

/** The receipts were confirmed before the invoice they pay existed: those that name none are asked again, in the order they
    were confirmed, each without the money confirmed after it. One that names its invoice keeps it. */
async function nameInvoices(sb: Parameters<typeof linkReceiptInvoiceBestEffort>[0], receipts: readonly ReceiptOfContract[]): Promise<void> {
  const onOrders = receipts.filter((r) => r.payment_source === 'SOPAY');
  for (const [i, r] of onOrders.entries()) {
    await linkReceiptInvoiceBestEffort(sb, Number(r.receipt_id), { includeFormal: true, onlyUnnamed: true, confirmedAfter: onOrders.slice(i + 1).map((x) => x.payment_id) });
  }
}

/** `on` false: the company does not let the system invoice, so the screen offers the next instalment as before.
    `follows`: it was not done in time to answer, and goes on behind the answer. */
export interface BilledAfterConfirm { on: boolean; issued: IssuedInvoice[]; follows?: true }

async function billReceipts(c: C, receiptIds: readonly number[]): Promise<BilledAfterConfirm> {
  try {
    const actor = systemActor(c);
    const sb = c.get('supabase');
    const sql = sqlFor(c.env);
    if (!sql) return { on: false, issued: [] };
    const contracts = await contractsOfReceipts(renoDbOf(sql), actor.companyId, receiptIds);
    const { issued } = await billPaidStages({ sql, sb }, { actor, soDocNos: contracts.map((r) => r.so_doc_no), startWithinMs: START_WITHIN_MS });
    const billed = new Set(issued.map((i) => i.soDocNo));
    await nameInvoices(sb, contracts.filter((r) => billed.has(r.so_doc_no)));
    return { on: true, issued };
  } catch (err) {
    console.error('[renovation-auto-bill] confirmed receipts not billed:', receiptIds, err);
    return { on: false, issued: [] };
  }
}

/** Lets `work` go on after the answer. False where nothing can (reading executionCtx throws in a test): the answer waits. */
function goesOnBehind(c: C, work: Promise<unknown>): boolean {
  try { c.executionCtx.waitUntil(work); return true; } catch { return false; }
}

/** For the confirm that waits for its invoice: null when it confirmed nothing. */
export async function billNewlyConfirmed(c: C): Promise<BilledAfterConfirm | null> {
  const receiptIds = takeNewlyConfirmed(c.get('supabase'));
  if (receiptIds.length === 0) return null;
  if (!(await switchedOn(c))) return { on: false, issued: [] };
  const work = billReceipts(c, receiptIds);
  /* Asked for before the wait: a page closed meanwhile must not cut an invoice off from its journal. */
  const goesOn = goesOnBehind(c, work);
  const late = new Promise<null>((resolve) => { setTimeout(() => { resolve(null); }, ANSWER_WITHIN_MS); });
  const billed = await Promise.race([work, late]);
  return billed ?? (goesOn ? { on: true, issued: [], follows: true } : work);
}

/** On every accounting route: the receipts it turned formal are billed once it has answered. */
export async function billPaidAfterConfirm(c: C, next: Next): Promise<void> {
  await next();
  const receiptIds = takeNewlyConfirmed(c.get('supabase'));
  if (receiptIds.length === 0) return;
  const work = switchedOn(c).then((on) => (on ? billReceipts(c, receiptIds) : null));
  if (!goesOnBehind(c, work)) await work;
}

/** After a contract is signed, its terms change or its hold is taken off: what the confirmed money covers in full is
    invoiced, while the company's switch is on. `sql` is the request's own connection; `asked` is the person who asked for
    it, null when nobody did. */
export async function billPaidOnContract(c: C, sql: RetryingSql, soDocNo: string, asked: RenoActor | null = null): Promise<IssuedInvoice[]> {
  const run = await billPaidStages({ sql, sb: c.get('supabase') }, { actor: asked ?? systemActor(c), soDocNos: [soDocNo], startWithinMs: START_WITHIN_MS });
  return run.issued;
}
