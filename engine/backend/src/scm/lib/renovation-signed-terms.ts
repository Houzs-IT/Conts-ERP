import { z } from 'zod';
import { auditSo, refuse, type RenoDb } from './renovation-db';
import type { RenoActor } from './renovation-quotation';
import { billingView } from './renovation-billing';
import { readContractHead } from './renovation-so';
import { agreedPaymentRow, percentsOfAgreedAmounts, unplacedSen } from '../shared/renovation-money';
import { fmtSen } from '../shared/format';

const paymentsSchema = z.array(z.object({
  seq: z.number().int().positive(),
  amountSen: z.number().int().nonnegative(),
  description: z.string().trim().max(1000),
})).min(1).max(99).refine((payments) => new Set(payments.map((payment) => payment.seq)).size === payments.length, 'Two payments share one number.');

export type SignedPayment = z.infer<typeof paymentsSchema>[number];

export function parseSignedPayments(input: unknown): SignedPayment[] {
  const parsed = paymentsSchema.safeParse(input);
  if (!parsed.success) throw refuse(400, 'invalid_body', parsed.error.issues.map((issue) => `payments.${issue.path.join('.')}: ${issue.message}`).join('; '));
  return parsed.data;
}

const describePayment = (pctBp: number, amountSen: number, description: string): string =>
  [`${pctBp / 100}%`, fmtSen(amountSen), description].filter(Boolean).join(' - ');

export async function setSignedPaymentTerms(
  db: RenoDb, actor: RenoActor, soDocNo: string, payments: SignedPayment[],
): Promise<{ soDocNo: string; instalments: number }> {
  const head = await readContractHead(db, soDocNo, actor.companyId, true);
  if (head.status === 'CANCELLED') throw refuse(409, 'contract_cancelled', `${soDocNo} is cancelled; its payment terms can no longer change.`);
  const view = await billingView(db, soDocNo, actor.companyId);
  if (view.instalments.length === 0) throw refuse(409, 'no_terms', `${soDocNo} has no payment terms to change.`);
  const rows = view.instalments.map(agreedPaymentRow);
  const totalSen = view.revisedContractSen + view.creditedSen;
  const openSeqs = new Set(rows.filter((row) => !row.isLocked).map((row) => row.seq));
  if (openSeqs.size === 0) throw refuse(409, 'all_invoiced', 'Payment terms are locked: every payment is invoiced.');
  if (payments.length !== openSeqs.size || !payments.every((payment) => openSeqs.has(payment.seq))) {
    throw refuse(409, 'terms_changed', 'A payment was invoiced or changed while this was open. Reload the order and try again.');
  }
  const sentBySeq = new Map(payments.map((payment) => [payment.seq, payment]));
  const agreedRows = rows.map((row) => ({ ...row, amountSen: sentBySeq.get(row.seq)?.amountSen ?? row.amountSen }));
  const leftSen = unplacedSen(agreedRows, totalSen);
  if (leftSen !== 0) {
    const gap = leftSen > 0 ? `${fmtSen(leftSen)} still to place` : `${fmtSen(-leftSen)} over the order total`;
    throw refuse(422, 'terms_total', `${gap}. The payments must equal the order total of ${fmtSen(totalSen)}.`);
  }
  const percents = percentsOfAgreedAmounts(agreedRows, totalSen);
  const changes: Array<{ field: string; from: string; to: string }> = [];
  for (const current of view.instalments) {
    const before = agreedPaymentRow(current);
    const row = { ...before, amountSen: sentBySeq.get(current.seq)?.amountSen ?? before.amountSen };
    const sent = sentBySeq.get(row.seq);
    if (!sent) {
      await db.q('update scm.reno_doc_instalments set amount_sen = $3 where so_doc_no = $1 and seq = $2::int', [soDocNo, row.seq, row.amountSen]);
      continue;
    }
    const pctBp = percents.get(row.seq) ?? row.pctBp;
    await db.q('update scm.reno_doc_instalments set amount_sen = $3, pct_bp = $4::int, description = $5 where so_doc_no = $1 and seq = $2::int',
      [soDocNo, row.seq, row.amountSen, pctBp, sent.description]);
    const from = describePayment(current.pctBp, before.amountSen, current.description);
    const to = describePayment(pctBp, row.amountSen, sent.description);
    if (from !== to) changes.push({ field: current.label || `Payment ${row.seq}`, from, to });
  }
  if (changes.length > 0) {
    await auditSo(db, { companyId: actor.companyId, docNo: soDocNo, action: 'UPDATE', actorName: actor.name, note: 'Payment terms changed on a signed order', changes });
  }
  return { soDocNo, instalments: agreedRows.length };
}
