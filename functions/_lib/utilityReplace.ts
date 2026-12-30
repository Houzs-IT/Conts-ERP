import { type Env, all, one, run } from './db';
import { isExpenseLocked } from './expenses';
import { ownerLinesOf } from './lockGuards';
import { PAY_SEN, RETURNED } from './utilityRequests';
import type { SentBackBill } from '../../src/lib/utilityReplace';

/** A bill on a payment request that came back, replaced by its new page on Scan bills (owner, 30 Dec 2026; what the
 *  screen says and ticks: src/lib/utilityReplace.ts). The bill keeps its id, so its request and number, the month it is
 *  deducted in and what a Utilities lock kept of it stay with it: a locked month keeps its figure and the difference goes
 *  on as a late change, as when its amount is edited (api/expenses/utilities/bills/[id].ts). */

const lastDay = (ym: string) => { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y!, m!, 0)).toISOString().slice(0, 10); };

/** The bill a page for this unit, kind and month would replace: the only one on file there (on the account, when one is
 *  named), on a request that came back. Null when there is none, when there are several, or while finance has it. */
export async function sentBackBill(env: Env, at: { unitId: string; kind: string; billMonth: string; accountId?: string | null }): Promise<SentBackBill | null> {
  const rows = await all<{ id: string; unit_id: string; deduct_month: string; charge_to: string; paid_at: string | null; split_of: string | null; period_from: string | null; period_to: string | null;
    whole: number; parts: boolean; typed_part: number; request_no: string | null; status: string | null; reason: string | null }>(env, `
    SELECT e.id, e.unit_id, e.deduct_month, e.charge_to, e.paid_at, e.split_of, left(e.period_from::text, 10) AS period_from, left(e.period_to::text, 10) AS period_to,
           ${PAY_SEN} AS whole, EXISTS (SELECT 1 FROM expenses x WHERE x.split_of = e.id) AS parts,
           (SELECT coalesce(-sum(o.amount), 0) FROM owner_adjustments o WHERE o.expense_id = e.id AND o.kind = 'charge' AND o.description LIKE '%: the owner''s own part') AS typed_part,
           q.request_no, q.status, q.reason
    FROM expenses e LEFT JOIN utility_bill_scans s ON s.expense_id = e.id LEFT JOIN utility_payment_requests() q ON q.id = e.payment_request_id
    WHERE e.unit_id = ? AND e.category = ? AND e.incurred_on >= ? AND e.incurred_on <= ?
      AND (?::text IS NULL OR e.reference = (SELECT a.account_no FROM unit_utility_accounts a WHERE a.id = ?))`,
    at.unitId, at.kind, `${at.billMonth}-01`, lastDay(at.billMonth), at.accountId ?? null, at.accountId ?? null);
  const r = rows[0];
  if (!r || rows.length > 1 || !r.status || !RETURNED.has(r.status)) return null;
  const problem = r.split_of || r.parts ? 'It is split with other units: undo the split on Utility bills, then record this page.'
    : r.paid_at ? 'It is marked as paid already, so it is not replaced.'
    : await isExpenseLocked(env, r) ? 'Its owner statement is final, so it is not replaced.'
    : (await ownerLinesOf(env, r.id)).closed ? "The owner's line for it is on a closed owner statement, so it is not replaced."
    : null;
  return {
    id: r.id, unitId: at.unitId, kind: at.kind, billMonth: at.billMonth, requestNo: r.request_no, status: r.status, reason: r.reason,
    amountSen: Number(r.whole), typedPartSen: Number(r.typed_part), chargeTo: r.charge_to, periodFrom: r.period_from, periodTo: r.period_to, problem,
  };
}

/** The new page put on the old bill: its amount, words, period and file. The old bill's owner lines go (they are worked
 *  out again from the page) and its scan lets go of it. Answers with the month it is deducted in: the one it was, or a
 *  later one when the change puts it into a locked month (the expenses trigger, migration 0323). */
export async function putInPlace(tx: Env, id: string, b: { description: string; amountSen: number; recordOnly: boolean; accountNo: string; chargeTo: string; documentId: string;
  periodFrom: string | null; periodTo: string | null; ownerPaid: boolean }): Promise<string> {
  await run(tx, 'DELETE FROM owner_adjustments WHERE expense_id = ?', id);
  await run(tx, 'UPDATE utility_bill_scans SET expense_id = NULL WHERE expense_id = ?', id);
  const r = await one<{ deduct_month: string }>(tx, `UPDATE expenses SET description = ?, amount = ?, record_only = ?, reference = ?, charge_to = ?, receipt_document_id = ?, period_from = ?, period_to = ?, owner_paid = ?
    WHERE id = ? RETURNING deduct_month`, b.description, b.amountSen, b.recordOnly, b.accountNo, b.chargeTo, b.documentId, b.periodFrom, b.periodTo, b.ownerPaid, id);
  return r!.deduct_month;
}
