// ----------------------------------------------------------------------------
// Cleaning's income from Rental (chew, 22 Dec 2026): what Rental pays the Cleaning team for each clean, at the clean's
// internal cost. chew, of the internal cost on the cleans: "那个是我们内部的收费啊，算是cleaning 部门的income啊，他的成本
// 应该就是开销和staff cost". It is worked out from the cleaning records and never booked; asked whether it needs an
// entry, chew: "其实需要记账吗？" … "应该不需要吧，毕竟他的实际费用是cleaning department的薪水吧". The Profit and loss
// page's Cleaning view adds it to the team's own lines in the ledger when it shows the figures from the records.
//
//   GET /accounting/reports/cleaning-charge?from=YYYY-MM-DD&to=YYYY-MM-DD
//
// The cleans: every finished clean on a unit whose own day falls in [from, to] (public.conts_cleaning_jobs, its job_day:
// the day it is priced on, not the day it was marked done; chew, 2 Dec 2026: "这个工作是 10 月的就会是 10 月的，11 月就是 11
// 月的"), at its internal cost (cleaner_pay: Cleaning setup's Internal cost). A long-term unit's cleans count too: the company bears them (chew, 21 Dec 2026: "照理，它的清洁费、水电费全部都是我们公司
// 自己承担"), so Rental pays Cleaning for them as for any other. Left out:
//   · an outside client's clean (no unit): the client's invoice is Cleaning's income in the ledger already;
//   · a clean after an owner's own stay (stay_channel owner_stay, migration 0523): the owner pays for it, not Rental
//     (chew, 22 Dec 2026).
// A unit's clean with no internal cost is counted apart (noCost), so a gap never passes for nothing. What else finance
// checks on the cleans, and cleaning costs saved in another place, is acc/cleaning-checks.ts.
// ----------------------------------------------------------------------------

import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { paginateAll } from '../scm/lib/paginate-all';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** The longest period asked for at once: the page asks for a year at most. */
export const MAX_DAYS = 400;
/** The cleans' names as the office knows them (functions/_lib/cleaningBilling.ts KIND_NAME). */
const KIND_LABEL: Record<string, string> = { turnover: 'Basic clean', deep_clean: 'Deep clean', light_clean: 'Light clean' };
const KIND_ORDER = ['turnover', 'deep_clean', 'light_clean'];
/** The channel of an owner's own stay (pos.reservations.channel). */
export const OWNER_STAY = 'owner_stay';

/** A finished clean as public.conts_cleaning_jobs gives it. Money in sen. */
export type ChargeJob = { id?: string; kind: string; unit_id: string | null; cleaner_pay: number | string | null; stay_channel: string | null };
export type ChargeKind = { kind: string; label: string; cleans: number; chargeSen: number };
export type CleaningCharge = {
  from: string; to: string;
  /** What Rental pays Cleaning for the period's cleans, and how many cleans that is. */
  chargeSen: number; cleans: number;
  /** The same, by the type of clean: Basic clean first, then Deep, then Light. */
  kinds: ChargeKind[];
  /** Cleans on a unit with no internal cost: not counted. */
  noCost: number;
  /** Cleans after an owner's own stay: the owner's, not counted. */
  ownerStay: number;
};

/** The period's cleans as Rental's charge to Cleaning. Pure. */
export function chargeOf(jobs: readonly ChargeJob[]): Omit<CleaningCharge, 'from' | 'to'> {
  const kinds = new Map<string, ChargeKind>();
  let noCost = 0;
  let ownerStay = 0;
  for (const j of jobs) {
    if (!j.unit_id) continue;
    if (j.stay_channel === OWNER_STAY) { ownerStay += 1; continue; }
    if (j.cleaner_pay == null || j.cleaner_pay === '') { noCost += 1; continue; }
    const k = kinds.get(j.kind) ?? { kind: j.kind, label: KIND_LABEL[j.kind] ?? j.kind, cleans: 0, chargeSen: 0 };
    k.cleans += 1;
    k.chargeSen += Number(j.cleaner_pay);
    kinds.set(j.kind, k);
  }
  const rank = (k: string) => (KIND_ORDER.includes(k) ? KIND_ORDER.indexOf(k) : KIND_ORDER.length);
  const list = [...kinds.values()].sort((a, b) => rank(a.kind) - rank(b.kind) || a.kind.localeCompare(b.kind));
  return {
    chargeSen: list.reduce((n, k) => n + k.chargeSen, 0),
    cleans: list.reduce((n, k) => n + k.cleans, 0),
    kinds: list, noCost, ownerStay,
  };
}

/** The finished cleans whose own day is in [from, to]. */
export async function cleansIn(sb: any, from: string, to: string): Promise<ChargeJob[]> {
  const r = await paginateAll((f: number, t: number) => sb.schema('public').from('conts_cleaning_jobs')
    .select('id, kind, unit_id, cleaner_pay, stay_channel')
    .gte('job_day', from).lte('job_day', to).order('id').range(f, t));
  if (r.error) throw new Error(`cleaning charge: cleans: ${(r.error as { message?: string }).message ?? 'failed'}`);
  return (r.data ?? []) as ChargeJob[];
}

export async function cleaningCharge(sb: any, from: string, to: string): Promise<CleaningCharge> {
  return { from, to, ...chargeOf(await cleansIn(sb, from, to)) };
}

/** Whole days from `from` to `to`, both counted. */
const daysIn = (from: string, to: string): number => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1;

/** What is wrong with a period asked for, in words; null when it can be read. */
export function periodProblem(from: string, to: string): string | null {
  if (!DAY.test(from) || !DAY.test(to) || from > to) return 'from and to must be YYYY-MM-DD, from on or before to.';
  return daysIn(from, to) > MAX_DAYS ? `Ask for ${MAX_DAYS} days at most.` : null;
}

export const cleaningChargeHandler = async (c: Ctx): Promise<Response> => {
  /* A P&L figure: the statements' own key, as the P&L. */
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '');
  const to = String(c.req.query('to') ?? '');
  const problem = periodProblem(from, to);
  if (problem) return c.json({ error: 'bad_period', message: problem }, 400);
  try { return c.json(await cleaningCharge(c.get('supabase'), from, to)); }
  catch (e) { return c.json({ error: 'load_failed', reason: (e as Error).message }, 500); }
};
