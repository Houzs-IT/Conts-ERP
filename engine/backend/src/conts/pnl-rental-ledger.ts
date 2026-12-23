// ----------------------------------------------------------------------------
// Profit and loss · Rental, from the ledger: the same accounts by contract type (chew, 22 Dec 2026: "这样可以分成两个报表吗？
// 一个是根据unit report的， 一个是根据总账的").
//
//   GET /accounting/reports/rental-ledger?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// Rental's own lines, as the page's Rental view has them (the Rental department less the Cleaning and Maintenance teams).
// A line for a unit goes in the column of the contract type the unit had in the line's month; Property OS says which
// (pnl-rental-split.ts askUnitPlaces: the Unit report's own rule). Each column is a P&L of its own, built as every P&L is
// (scm/routes/accounting-reports.ts buildPnl), so its accounts and headings are the statement's.
//
// Lines with no unit, and lines for a unit in no column, are in the page's Total alone; `left` says how much:
//   { columns: { ps, lt, lm, r2r }, left: { noUnit, own, none } }   — left: the income and the costs, in sen
// ----------------------------------------------------------------------------
import { periodProblem } from '../acc/cleaning-charge';
import { addMonths, monthsBetween } from '../acc/dashboard';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { mapBounded } from '../scm/lib/concurrency';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { paginateAll } from '../scm/lib/paginate-all';
import { allowedIds } from '../scm/routes/accounting-report-layouts';
import { buildPnl, dbSources, readWindows, sumGlRows, type PnlReport } from '../scm/routes/accounting-reports';
import { askerEmail, askUnitPlaces, NO_EMAIL, RENTAL_COLUMNS, type RentalColumn, type UnitPlace } from './pnl-rental-split';
import { cleaningTeam, loadSubDepartments, maintenanceTeam } from './sub-departments';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;
type Line = Record<string, unknown>;
/** Lines in no column: with no unit, the company's own use, a unit with no contract that month. */
export type LeftOut = Record<'noUnit' | 'own' | 'none', { incomeSen: number; costSen: number }>;
export type RentalLedger = { from: string; to: string; columns: Record<RentalColumn, PnlReport>; left: LeftOut };

/** Rental's lines in the period, without the two teams'. */
async function rentalLines(sb: any, companyId: number, from: string, to: string): Promise<Line[]> {
  const [teams, reads] = await Promise.all([
    loadSubDepartments(sb, companyId),
    mapBounded(readWindows(from, to), 6, (w) => paginateAll((f, t) => sb.from('v_gl_entries')
      .select('account_code, account_name, account_type, debit_sen, credit_sen, posted, reversed, reversed_by_je, entry_date, unit_id, sub_department_id')
      .eq('company_id', companyId).eq('department', 'rental').gte('entry_date', w.from).lte('entry_date', w.to).range(f, t))),
  ]);
  if (!teams.ok) throw new Error(`departments: ${teams.error}`);
  const failed = reads.find((r) => r.error)?.error;
  if (failed) throw new Error(`ledger: ${failed.message}`);
  const other = new Set([cleaningTeam(teams.list)?.id, maintenanceTeam(teams.list)?.id].filter((id) => id != null));
  return reads.flatMap((r) => (r.data ?? []) as Line[]).filter((l) => !(l.sub_department_id != null && other.has(String(l.sub_department_id))));
}

/** The lines by where each unit was in the line's month; a unit Property OS does not know has no contract. Pure. */
export function placeLines(lines: readonly Line[], places: ReadonlyMap<string, Record<string, UnitPlace>>): Record<UnitPlace | 'noUnit', Line[]> {
  const out: Record<UnitPlace | 'noUnit', Line[]> = { ps: [], lt: [], lm: [], r2r: [], own: [], none: [], noUnit: [] };
  for (const l of lines) {
    out[l.unit_id ? places.get(String(l.entry_date).slice(0, 7))?.[String(l.unit_id)] ?? 'none' : 'noUnit'].push(l);
  }
  return out;
}

export async function rentalLedger(sb: any, companyId: number, layoutIds: number[], places: ReadonlyMap<string, Record<string, UnitPlace>>, from: string, to: string): Promise<RentalLedger> {
  const src = dbSources(sb, companyId, layoutIds, 'rental');
  /* The chart, the roles and the layout are the same for every column: read once. */
  const [lines, accounts, roles, layout] = await Promise.all([rentalLines(sb, companyId, from, to), src.accounts(), src.roles(), src.layout('pnl')]);
  const placed = placeLines(lines, places);
  const pnlOf = async (own: Line[]): Promise<PnlReport> => {
    const r = await buildPnl({
      ...src, accounts: async () => accounts, roles: async () => roles, layout: async () => layout, sums: async () => ({ ok: true, sums: sumGlRows(own) }),
    }, companyId, from, to);
    if (!r.ok) throw new Error(r.reason);
    return r.report;
  };
  const leftOf = async (own: Line[]) => {
    const t = (await pnlOf(own)).totals;
    return { incomeSen: t.tradingIncomeSen + t.otherIncomeSen, costSen: t.costOfSalesSen + t.expensesSen + t.taxationSen };
  };
  const [ps, lt, lm, r2r] = await Promise.all(RENTAL_COLUMNS.map((k) => pnlOf(placed[k]))) as [PnlReport, PnlReport, PnlReport, PnlReport];
  const [noUnit, own, none] = await Promise.all([leftOf(placed.noUnit), leftOf(placed.own), leftOf(placed.none)]);
  return { from, to, columns: { ps, lt, lm, r2r }, left: { noUnit, own, none } };
}

export const rentalLedgerHandler = async (c: Ctx): Promise<Response> => {
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const problem = periodProblem(from, to);
  if (problem) return c.json({ error: 'bad_period', message: problem }, 400);
  const email = askerEmail(c);
  if (!email) return c.json(NO_EMAIL, 403);
  const first = from.slice(0, 7);
  const asked = await askUnitPlaces(c.env, email, Array.from({ length: monthsBetween(first, to.slice(0, 7)) }, (_, i) => addMonths(first, i)));
  if (!asked.ok) return c.json({ error: 'unit_report', message: asked.reason }, asked.status);
  try { return c.json(await rentalLedger(c.get('supabase'), co.companyId, allowedIds(c), asked.places, from, to)); }
  catch (e) { return c.json({ error: 'load_failed', message: `Rental's lines by contract type could not be read: ${(e as Error).message}` }, 500); }
};
