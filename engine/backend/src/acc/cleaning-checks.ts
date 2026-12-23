// ----------------------------------------------------------------------------
// What finance checks beside Profit and loss · Cleaning, for a period. They were the Cleaning P&L page's Checks (chew,
// 2 Dec 2026); chew agreed on 22 Dec 2026 that the page goes and its Checks move to the Cleaning view. None of it is in
// the figures; it is what may be missing from them:
//
//   GET /accounting/reports/cleaning-checks?from=YYYY-MM-DD&to=YYYY-MM-DD
//
//   · noPrice: finished cleans of the period (their own day, as acc/cleaning-charge.ts counts them) with no price, so
//     nobody can be charged for them;
//   · notCharged: cleans on a unit that are priced and not charged to the owner yet. A clean after an owner's own stay
//     is not one of them: that owner pays for it on its own (chew, 22 Dec 2026);
//   · elsewhere: the period's costs on a cleaning or laundry account left under Rental (general). Tagged to Cleaning on
//     the voucher, they count in its figures. Costs tagged to another team, or on the renovation side, are not listed.
//
// Cleans with no internal cost come with the cleans themselves (acc/cleaning-charge.ts, noCost).
// ----------------------------------------------------------------------------

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { paginateAll } from '../scm/lib/paginate-all';
import { defaultSubDepartment, loadSubDepartments, type SubDepartment } from '../conts/sub-departments';
import { OWNER_STAY, periodProblem } from './cleaning-charge';
import { countsInTheBooks } from './reversal-pairs';
import { pnlTypes } from './sub-department-spend';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;
type Row = Record<string, any>;

/** An account whose name says cleaning or laundry. */
export const CLEANING_ACCOUNT = /clean|laundr|linen/i;

/** A finished clean as public.conts_cleaning_jobs gives it. Money in sen. */
export type CheckedJob = {
  unit_id: string | null; stay_channel: string | null;
  amount: number | string | null; billed_sen: number | string | null; owner_charged: number | string | null;
};
export type CostLine = { jeNo: string; date: string; source: string; accountCode: string; accountName: string; amountSen: number; notes: string | null };
export type CleaningChecks = {
  from: string; to: string;
  noPrice: number;
  notCharged: { cleans: number; amountSen: number };
  elsewhere: { amountSen: number; lines: CostLine[] };
};

const sen = (v: number | string | null): number | null => (v == null || v === '' ? null : Number(v));

/** The cleans' part. A clean's price is what the owner was charged, else what an outside client's invoice bills it at,
 *  else its own. Pure. */
export function checkCleans(jobs: readonly CheckedJob[]): Pick<CleaningChecks, 'noPrice' | 'notCharged'> {
  let noPrice = 0;
  const notCharged = { cleans: 0, amountSen: 0 };
  for (const j of jobs) {
    const charged = sen(j.owner_charged);
    const price = charged ?? sen(j.billed_sen) ?? sen(j.amount);
    if (price == null) { noPrice += 1; continue; }
    if (j.unit_id && charged == null && j.stay_channel !== OWNER_STAY) { notCharged.cleans += 1; notCharged.amountSen += price; }
  }
  return { noPrice, notCharged };
}

/** The finished cleans whose own day is in [from, to]. */
async function cleansIn(sb: any, from: string, to: string): Promise<CheckedJob[]> {
  const r = await paginateAll((f: number, t: number) => sb.schema('public').from('conts_cleaning_jobs')
    .select('id, unit_id, stay_channel, amount, billed_sen, owner_charged')
    .gte('job_day', from).lte('job_day', to).order('id').range(f, t));
  if (r.error) throw new Error(`cleaning checks: cleans: ${(r.error as { message?: string }).message ?? 'failed'}`);
  return (r.data ?? []) as CheckedJob[];
}

/** The period's cleaning and laundry costs left under Rental (general), oldest first. */
async function leftUnderGeneral(sb: any, companyId: number, from: string, to: string): Promise<CleaningChecks['elsewhere']> {
  const [loaded, types] = await Promise.all([loadSubDepartments(sb, companyId), pnlTypes(sb, companyId)]);
  if (!loaded.ok) throw new Error(`cleaning checks: ${loaded.error}`);
  let general: SubDepartment | null = null;
  try { general = defaultSubDepartment(loaded.list, 'rental'); } catch { general = null; }
  const codes = [...types].filter(([, t]) => t.type === 'EXPENSE' && CLEANING_ACCOUNT.test(t.name)).map(([code]) => code);
  if (codes.length === 0) return { amountSen: 0, lines: [] };
  const r = await paginateAll((f: number, t: number) => sb.from('v_gl_entries')
    .select('line_id, je_no, entry_date, source_type, source_doc_no, account_code, debit_sen, credit_sen, notes, posted, reversed, reversed_by_je, department, sub_department_id')
    .eq('company_id', companyId).in('account_code', codes).eq('department', 'rental').gte('entry_date', from).lte('entry_date', to)
    .order('entry_date').order('je_no').order('line_id').range(f, t));
  if (r.error) throw new Error(`cleaning checks: ledger lines: ${(r.error as { message?: string }).message ?? 'failed'}`);
  const lines = ((r.data ?? []) as Row[])
    .filter((l) => countsInTheBooks(l) && (l.sub_department_id == null || String(l.sub_department_id) === general?.id))
    .map((l): CostLine => ({
      jeNo: String(l.je_no ?? ''), date: String(l.entry_date ?? '').slice(0, 10), source: `${l.source_type ?? ''} ${l.source_doc_no ?? ''}`.trim(),
      accountCode: String(l.account_code), accountName: types.get(String(l.account_code))!.name,
      amountSen: Number(l.debit_sen ?? 0) - Number(l.credit_sen ?? 0), notes: l.notes ?? null,
    }))
    .filter((l) => l.amountSen !== 0);
  return { amountSen: lines.reduce((n, l) => n + l.amountSen, 0), lines };
}

export async function cleaningChecks(sb: any, companyId: number, from: string, to: string): Promise<CleaningChecks> {
  const [jobs, elsewhere] = await Promise.all([cleansIn(sb, from, to), leftUnderGeneral(sb, companyId, from, to)]);
  return { from, to, ...checkCleans(jobs), elsewhere };
}

export const cleaningChecksHandler = async (c: Ctx): Promise<Response> => {
  /* A P&L figure: the statements' own key, as the P&L. */
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const problem = periodProblem(from, to);
  if (problem) return c.json({ error: 'bad_period', message: problem }, 400);
  try { return c.json(await cleaningChecks(c.get('supabase'), co.companyId, from, to)); }
  catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
};
