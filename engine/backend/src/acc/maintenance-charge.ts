// ----------------------------------------------------------------------------
// Maintenance's income (chew, 22 Dec 2026: worked out as Cleaning's is). Two parts:
//   · the jobs its technicians finish, each at the department charge its kind has on Maintenance > Job list on the day
//     it was finished. chew, 9 Dec 2026, of that charge: "其实是为了算他们做一次task 可能会和公司收多少，那个就会当做他部门
//     的income。然后就是会减掉他部门的开销";
//   · what owners are charged for a contractor's repair (Add. ded.), in the month it comes off the owner's month. chew,
//     22 Dec 2026: "算maintenance 先". The contractor's bill is Maintenance's cost, through the team it is tagged to.
// It is worked out from the records and never booked, as Cleaning's (acc/cleaning-charge.ts). The Profit and loss page's
// Maintenance view adds it to the team's own lines in the ledger when it shows the figures from the records.
//
//   GET /accounting/reports/maintenance-charge?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// The charges come from public.conts_maintenance_charges (migration 0526), which says what is a job, a check handed to
// the office, and a repair. A finished job with no kind yet, or whose kind has no department charge that day, is counted
// apart (noKind, noPrice), so a gap never passes for nothing. A job's owner charge is not read here: it is Rental's.
// ----------------------------------------------------------------------------

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { paginateAll } from '../scm/lib/paginate-all';
import { periodProblem } from './cleaning-charge';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;

/** A charge as public.conts_maintenance_charges gives it. Money in sen. A repair's id is its deduction's (pos.expenses). */
export type ChargeRow = { source: 'job' | 'check' | 'repair'; id?: string; kind: string | null; charge_sen: number | string | null };
export type JobKind = { kind: string; jobs: number; chargeSen: number };
export type MaintenanceCharge = {
  from: string; to: string;
  chargeSen: number;
  /** The technicians' finished jobs, by their name on the Job list, the most charged first. */
  jobs: { jobs: number; chargeSen: number; kinds: JobKind[] };
  /** Contractors' repairs charged to owners. */
  repairs: { repairs: number; chargeSen: number };
  /** Finished jobs with no kind yet: not counted. */
  noKind: number;
  /** Finished jobs whose kind has no department charge on the day: not counted. */
  noPrice: number;
};

/** The period's charges as Maintenance's income. Pure. */
export function chargeOf(rows: readonly ChargeRow[]): Omit<MaintenanceCharge, 'from' | 'to'> {
  const kinds = new Map<string, JobKind>();
  const repairs = { repairs: 0, chargeSen: 0 };
  let noKind = 0;
  let noPrice = 0;
  for (const r of rows) {
    const charge = r.charge_sen == null || r.charge_sen === '' ? null : Number(r.charge_sen);
    if (r.source === 'repair') { repairs.repairs += 1; repairs.chargeSen += charge ?? 0; continue; }
    if (!r.kind) { noKind += 1; continue; }
    if (charge == null) { noPrice += 1; continue; }
    const k = kinds.get(r.kind) ?? { kind: r.kind, jobs: 0, chargeSen: 0 };
    k.jobs += 1;
    k.chargeSen += charge;
    kinds.set(r.kind, k);
  }
  const list = [...kinds.values()].sort((a, b) => b.chargeSen - a.chargeSen || a.kind.localeCompare(b.kind));
  const jobs = { jobs: list.reduce((n, k) => n + k.jobs, 0), chargeSen: list.reduce((n, k) => n + k.chargeSen, 0), kinds: list };
  return { chargeSen: jobs.chargeSen + repairs.chargeSen, jobs, repairs, noKind, noPrice };
}

/** The charges dated in [from, to]. */
export async function chargesIn(sb: any, from: string, to: string): Promise<ChargeRow[]> {
  const r = await paginateAll((f: number, t: number) => sb.schema('public').from('conts_maintenance_charges')
    .select('source, id, kind, charge_sen')
    .gte('day', from).lte('day', to).order('source').order('id').range(f, t));
  if (r.error) throw new Error(`maintenance charge: ${(r.error as { message?: string }).message ?? 'failed'}`);
  return (r.data ?? []) as ChargeRow[];
}

export async function maintenanceCharge(sb: any, from: string, to: string): Promise<MaintenanceCharge> {
  return { from, to, ...chargeOf(await chargesIn(sb, from, to)) };
}

export const maintenanceChargeHandler = async (c: Ctx): Promise<Response> => {
  /* A P&L figure: the statements' own key, as Cleaning's. */
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const problem = periodProblem(from, to);
  if (problem) return c.json({ error: 'bad_period', message: problem }, 400);
  try { return c.json(await maintenanceCharge(c.get('supabase'), from, to)); }
  catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
};
