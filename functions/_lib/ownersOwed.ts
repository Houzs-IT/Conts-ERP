/** What the books owe each owner's unit for a month, and the voucher that pays it: a line of the month's bills to owners
 *  (engine: conts/owner-invoices.ts) and of the voucher Paid made on the Unit report (conts/owner-payments.ts), read with
 *  pos.owners_owed (migration 0533). Kept nowhere here, so a voucher cancelled there owes its units again by itself. */
import { type Env, all, one } from './db';

/** The voucher that pays a unit: in the ledger (`posted`), or waiting to be approved. */
export interface PaidBy { no: string; on: string; posted: boolean }
export interface BookedUnit { kind: 'PS' | 'LT'; statementId: string | null; unitId: string; sen: number; paidBy: PaidBy | null }

/** None before 0533 is applied; asked each time, as ledgerUnitRent (unitReport.ts). */
export async function ownersOwed(env: Env, month: string): Promise<BookedUnit[]> {
  if ((await one<{ ok: boolean }>(env, `SELECT to_regprocedure('pos.owners_owed(text)') IS NOT NULL AS ok`))?.ok !== true) return [];
  const rows = await all<{ kind: 'PS' | 'LT'; statement_id: string | null; unit_id: string; amount_sen: number | string; voucher_no: string | null; paid_on: string | null; posted: boolean | null }>(env,
    'SELECT kind, statement_id, unit_id, amount_sen, voucher_no, paid_on::text AS paid_on, posted FROM pos.owners_owed(?) ORDER BY kind, unit_id', month);
  return rows.map(r => ({
    kind: r.kind, statementId: r.statement_id, unitId: r.unit_id, sen: Number(r.amount_sen),
    paidBy: r.voucher_no ? { no: r.voucher_no, on: String(r.paid_on).slice(0, 10), posted: r.posted === true } : null,
  }));
}

const firstOf = (by: PaidBy[]): PaidBy | null => by.find(v => v.posted) ?? by[0] ?? null;

/** The voucher that pays a unit of a month's final statement: one in the ledger before one still to be approved. */
export async function statementPaidBy(env: Env, statementId: string, month: string): Promise<PaidBy | null> {
  return firstOf((await ownersOwed(env, month)).flatMap(u => (u.statementId === statementId && u.paidBy ? [u.paidBy] : [])));
}

/** The same for several statements, by id: those a voucher pays. Their money leaves by it, so a payout (functions/api/
 *  payouts) must not send it as well. */
export async function statementsPaidBy(env: Env, statementIds: readonly string[]): Promise<Map<string, PaidBy>> {
  if (!statementIds.length) return new Map();
  const months = await all<{ month: string }>(env, `SELECT DISTINCT substr(period_start, 1, 7) AS month FROM owner_statements
    WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(statementIds));
  const units: BookedUnit[] = [];
  for (const { month } of months) units.push(...await ownersOwed(env, month));
  return new Map([...new Set(statementIds)].flatMap(id => {
    const by = firstOf(units.flatMap(u => (u.statementId === id && u.paidBy ? [u.paidBy] : [])));
    return by ? [[id, by] as const] : [];
  }));
}
