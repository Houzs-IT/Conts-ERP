// ----------------------------------------------------------------------------
// Profit and loss · Rental, split by contract type (finance, 18 Dec 2026, the P&L design).
//
//   GET /accounting/reports/rental-split?month=YYYY-MM
//
// The Unit report's totals for one month by contract type, as Property OS works them out (its Unit report's own rows:
// functions/api/supply-chain/pnl-rental-split.ts, src/lib/rentalSplit.ts), in sen:
//   ps:  { income }        — the Operator share (before the agent's cut)
//   lt:  { income, cost }  — Net Reservation Income, Owner payout
//   r2r: { income, cost }  — Net Income, Owner payout
//   cleaning               — the cleaning charged to these units, already off their income
// LM (listing management) is not here: the page reads it from the ledger (550-0060 Long Term Income). Finance books any
// tenant's rent there, an LT or R2R unit's too, so `rent` says how much of the month's 550-0060 is theirs, not LM's
// (finance, 21 Dec 2026: the R2R units' rent counted twice, in R2R from their contracts and in LM from the ledger):
//   rent: { lt, r2r }      — rent only the ledger has: it joins its unit's own column
//   rent: { counted }      — rent the split already has: it is left out (a rent to rent's from its contract, a long-term
//                            let's as received, from these same lines: functions/_lib/unitReport.ts tenantRent)
//
// Asked server to server, signed with the single sign-on secret both servers hold, for the person asking (by email).
// Property OS answers only if that person is active and may open the Unit report there; here they must also be able
// to read the financial statements, as for every P&L.
// ----------------------------------------------------------------------------
import { monthEnd } from '../acc/dashboard';
import { countsInTheBooks } from '../acc/reversal-pairs';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { paginateAll } from '../scm/lib/paginate-all';
import { signStatement } from './mcp/propertyOs';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped throughout the acc layer */
type Ctx = any;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const SPLIT_AUDIENCE = 'pnl-rental-split';
/** Long Term Income: where finance books a tenant's rent, and what LM reads (engine/frontend/src/conts/profitAndLoss.ts). */
export const RENT_ACCOUNT = '550-0060';

/** An LT or R2R unit; `counted`: the split already has its tenant's rent (src/lib/rentalSplit.ts). */
export type RentUnit = { unitId: string; type: 'lt' | 'r2r'; counted: boolean };
export type RentalSplit = {
  ps: { income: number; units: number };
  lt: { income: number; cost: number; units: number };
  r2r: { income: number; cost: number; units: number };
  cleaning: number;
};
/** The part of the month's 550-0060 that is LT and R2R units' rent, in sen. */
export type UnitRent = { lt: number; r2r: number; counted: number };

export type SplitAnswer = { ok: true; split: RentalSplit; rentUnits: RentUnit[] } | { ok: false; status: number; reason: string };

const isSplit = (v: any): v is RentalSplit & { rentUnits: RentUnit[] } =>
  !!v && typeof v.ps?.income === 'number' && typeof v.lt?.income === 'number' && typeof v.lt?.cost === 'number'
  && typeof v.r2r?.income === 'number' && typeof v.r2r?.cost === 'number' && typeof v.cleaning === 'number' && Array.isArray(v.rentUnits);

/** Asks Property OS for one month's split, for `email`. */
export async function askRentalSplit(
  env: { CONTS_SSO_SECRET?: string; PUBLIC_APP_URL?: string }, email: string, month: string, fetcher: Fetcher = fetch,
): Promise<SplitAnswer> {
  const secret = env.CONTS_SSO_SECRET;
  const site = (env.PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  if (!secret || secret.length < 32 || !site) return { ok: false, status: 501, reason: 'The link to the Unit report is not set up on this environment.' };
  const statement = await signStatement(secret, { aud: SPLIT_AUDIENCE, email, exp: Date.now() + 45_000 });
  let res: Response;
  try {
    res = await fetcher(`${site}/api/supply-chain/pnl-rental-split`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ statement, months: [month] }),
      signal: AbortSignal.timeout(25_000),
    });
  } catch {
    return { ok: false, status: 502, reason: 'The Unit report could not be reached.' };
  }
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok) {
    const said = typeof body?.error?.message === 'string' ? body.error.message : typeof body?.message === 'string' ? body.message : null;
    return { ok: false, status: res.status === 403 ? 403 : 502, reason: said ?? `The Unit report answered HTTP ${res.status}.` };
  }
  const got = body?.months?.[month];
  if (!isSplit(got)) return { ok: false, status: 502, reason: "The Unit report's answer could not be read." };
  const { rentUnits, ...split } = got;
  return { ok: true, split, rentUnits };
}

/** The LT and R2R units' rent on 550-0060 in the month: what the books count in the Rental department, by unit. */
export async function unitRent(sb: any, companyId: number, month: string, units: readonly RentUnit[]): Promise<{ ok: true; rent: UnitRent } | { ok: false; reason: string }> {
  const { data, error } = await paginateAll((f, t) => sb.from('v_gl_entries')
    .select('unit_id, debit_sen, credit_sen, posted, reversed, reversed_by_je')
    .eq('company_id', companyId).eq('account_code', RENT_ACCOUNT).eq('department', 'rental')
    .gte('entry_date', `${month}-01`).lte('entry_date', monthEnd(month)).range(f, t));
  if (error) return { ok: false, reason: error.message };
  const unitOf = new Map(units.map((u) => [u.unitId, u]));
  const rent: UnitRent = { lt: 0, r2r: 0, counted: 0 };
  for (const l of (data ?? []) as any[]) {
    const unit = unitOf.get(String(l.unit_id ?? ''));
    if (unit && countsInTheBooks(l)) rent[unit.counted ? 'counted' : unit.type] += Number(l.credit_sen ?? 0) - Number(l.debit_sen ?? 0);
  }
  return { ok: true, rent };
}

export const rentalSplitHandler = async (c: Ctx): Promise<Response> => {
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const month = String(c.req.query('month') ?? '');
  if (!MONTH.test(month)) return c.json({ error: 'bad_month', message: 'month must be YYYY-MM.' }, 400);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const email = String(c.get('houzsUser')?.email ?? '').trim().toLowerCase();
  if (!email) return c.json({ error: 'no_email', message: 'Your account has no email to ask the Unit report with.' }, 403);
  const got = await askRentalSplit(c.env, email, month);
  if (!got.ok) return c.json({ error: 'unit_report', message: got.reason }, got.status);
  const own = await unitRent(c.get('supabase'), co.companyId, month, got.rentUnits);
  if (!own.ok) return c.json({ error: 'load_failed', message: `The rent in the ledger could not be read: ${own.reason}` }, 500);
  return c.json({ month, ...got.split, rent: own.rent });
};
