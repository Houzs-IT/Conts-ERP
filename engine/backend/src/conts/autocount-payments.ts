// Conts only (not part of Houzs's code): what AutoCount's payments to suppliers were for, as Receipts and payments
// (money-in-out.ts) prints them.
//
// AutoCount's payments (to November 2026) came over with the supplier, the unit or project and the amount of each line, but
// not with the bill it paid. The bills are here line by line (scm.acc_autocount_pi_lines, migration 0370: May to November
// 2026), and a line of a payment is as a rule what one bill has for one project. So a line is read as paying, of the
// supplier's bills dated up to a month after it,
//   1. the nearest one with that amount for one project, or in all;
//   2. else, with the voucher's other lines to the supplier, the nearest one with their amount together: its share of it;
//   3. else every bill of the supplier alike: each account's share of them, less those under a twentieth.
// The line keeps its own unit or project and department. A supplier with no bill here stays on the creditors.
import type { PageResult } from '../scm/lib/paginate-all';
import { chunkIn, paginateAhead } from '../scm/lib/paginate-all';

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- PostgREST client, untyped as in the modules it sits beside */
type Db = any;

/** What AutoCount calls the Cleaning team and In-house Reno (The Conts), among its projects. */
export const CLEANING_PROJECT = 'CLEANING';
export const THE_CONTS_PROJECT = 'INHSE RENO';
/** What a bill was for: the account, AutoCount's project and words, the amount. */
export type Cost = { code: string; project: string | null; words: string | null; sen: number };
/** One of AutoCount's purchase invoices, by its number and day there, without the supplier's own lines. */
export type KeptBill = { no: string; day: string; costs: Cost[] };

const sumOf = (list: ReadonlyArray<{ sen: number }>): number => list.reduce((s, x) => s + x.sen, 0);

/** What was paid of a bill, over its lines in proportion, in whole sen: the largest takes what rounding leaves, so the
    parts add up to what was paid. A bill paid in full is its own lines. */
export function shareOver<T extends { sen: number }>(paidSen: number, lines: readonly T[]): T[] {
  const total = sumOf(lines);
  if (total <= 0) return [];
  if (paidSen === total) return [...lines];
  const parts = lines.map((l) => ({ ...l, sen: Math.floor((paidSen * l.sen) / total) }));
  const largest = lines.reduce((best, l, i) => (l.sen > lines[best]!.sen ? i : best), 0);
  parts[largest]!.sen += paidSen - sumOf(parts);
  return parts.filter((p) => p.sen !== 0);
}

type Row = { pi_no: string; doc_date: string; supplier_code: string; account_code: string; project: string | null; description: string | null; debit_sen: number | string; credit_sen: number | string };
/** AutoCount's bills of some suppliers, or by their numbers. */
export async function keptBills(sb: Db, companyId: number, by: 'supplier_code' | 'pi_no', of: readonly string[]): Promise<PageResult<KeptBill & { supplier: string }>> {
  const { data, error } = await chunkIn<Row>(of, (batch, f, t) => sb.from('acc_autocount_pi_lines')
    .select('pi_no, doc_date, supplier_code, account_code, project, description, debit_sen, credit_sen').eq('company_id', companyId).in(by, batch)
    .order('pi_no').order('line_no').range(f, t), undefined, paginateAhead);
  if (error) return { data: null, error };
  const bills = new Map<string, KeptBill & { supplier: string }>();
  for (const l of data) {
    if (!bills.has(l.pi_no)) bills.set(l.pi_no, { no: l.pi_no, day: String(l.doc_date).slice(0, 10), supplier: l.supplier_code, costs: [] });
    if (l.account_code !== l.supplier_code) bills.get(l.pi_no)!.costs.push({ code: l.account_code, project: l.project, words: l.description, sen: Number(l.debit_sen) - Number(l.credit_sen) });
  }
  return { data: [...bills.values()], error: null };
}

/** How many days after a payment its bill may be dated: rent and supplies are often paid ahead of their bill. */
const LATEST = 31;
const dayOf = (day: string): number => Date.parse(day) / 86_400_000;

/** The nearest bill's costs that come to an amount: those for one project, else a whole bill's. */
function nearest(day: string, sen: number, bills: readonly KeptBill[]): Cost[] | null {
  if (sen <= 0) return null;
  const near = bills.map((b) => ({ ...b, after: dayOf(b.day) - dayOf(day) })).filter((b) => b.after <= LATEST)
    .sort((a, b) => Math.abs(a.after) - Math.abs(b.after) || a.no.localeCompare(b.no));
  const comes = (costs: Cost[]): boolean => sumOf(costs) === sen;
  const parts = near.flatMap(({ costs }) => [...new Set(costs.map((c) => c.project))].map((project) => costs.filter((c) => c.project === project)));
  return parts.find(comes) ?? near.find((b) => comes(b.costs))?.costs ?? null;
}

/** What a supplier's bills were for together, the Cleaning team's apart. */
function altogether(bills: readonly KeptBill[]): Cost[] {
  const at = new Map<string, Cost>();
  for (const { code, project: of, sen } of bills.flatMap((b) => b.costs)) {
    const project = of === CLEANING_PROJECT ? of : null;
    const key = `${code} ${project}`;
    at.set(key, { code, project, words: null, sen: (at.get(key)?.sen ?? 0) + sen });
  }
  const all = [...at.values()];
  const kept = all.filter((c) => c.sen * 20 >= sumOf(all));
  /* Which account a line was for is certain only where the bills have just the one. */
  return kept.length > 1 ? kept.map((c) => ({ ...c, words: 'No bill of this amount: shared as the supplier’s bills are' })) : kept;
}

/** What each line of a voucher to one supplier was for, `sens` their amounts: nothing where the supplier has no bill. */
export function paidFor(day: string, sens: readonly number[], bills: readonly KeptBill[]): Cost[][] {
  const own = sens.map((sen) => nearest(day, sen, bills));
  const together = sens.length > 1 && own.includes(null) ? nearest(day, sens.reduce((s, sen) => s + sen, 0), bills) : null;
  const rest = altogether(bills);
  return sens.map((sen, i) => shareOver(sen, own[i] ?? together ?? rest));
}
