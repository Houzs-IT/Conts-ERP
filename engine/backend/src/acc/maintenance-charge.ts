import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { paginateAll } from '../scm/lib/paginate-all';
import { periodProblem } from './cleaning-charge';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;

export type ChargeRow = { source: 'job' | 'check' | 'repair'; id?: string; kind: string | null; charge_sen: number | string | null };
export type JobKind = { kind: string; jobs: number; chargeSen: number };
export type MaintenanceCharge = {
  from: string; to: string;
  chargeSen: number;
  jobs: { jobs: number; chargeSen: number; kinds: JobKind[] };
  repairs: { repairs: number; chargeSen: number };
  noKind: number;
  noPrice: number;
};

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
