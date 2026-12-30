// ----------------------------------------------------------------------------
// Profit and loss · Rental, from the records: one month by contract type (finance, 18 Dec 2026; chew, 22 Dec 2026: the
// income and costs above, the operator's income below them, then the department's own lines).
//
//   GET /accounting/reports/rental-split?month=YYYY-MM
//
// Property OS works out the Unit report's figures by contract type (functions/api/supply-chain/pnl-rental-split.ts,
// src/lib/rentalSplit.ts); what only the engine has is added here. Money in sen:
//   columns     ps, lt, lm (listing management), r2r: income, cleaning, utilities, additional, misc, ownerBase, topUp,
//               rentBack, late, each the Unit report's own column
//   leftOut     units in no column: the company's own use, and with no contract that month
//   cleaning    what the columns' cleans cost inside the company (each clean's internal cost: acc/cleaning-charge.ts)
//   repairsSen  of the columns' additional deductions, contractors' repairs: Maintenance's income (acc/maintenance-charge.ts)
//   jobsSen     the technicians' jobs at the Job list's department charge: Maintenance's income too
//   paidBack    the payments owners paid back (O2), less the ones they made for us, by the payment's account
//               (o2-paid-back.ts); o2Left, the owner charges and credits that are for no payment of Rental's; booked, what
//               the month's own entries for them have on those accounts already
//
// Property OS is asked server to server, signed with the single sign-on secret both servers hold, for the person asking
// (by email). It answers only if that person is active and may open the Unit report there; here they must also be able to
// read the financial statements, as for every P&L. The ledger's side of the page asks it for the units' contract types
// alone (askUnitPlaces; pnl-rental-ledger.ts).
// ----------------------------------------------------------------------------
import { chargeOf as cleaningChargeOf, cleansIn } from '../acc/cleaning-charge';
import { monthEnd, MONTH_RE } from '../acc/dashboard';
import { chargeOf as maintenanceChargeOf, chargesIn } from '../acc/maintenance-charge';
import { requireActiveCompanyId } from '../scm/lib/companyScope';
import { canReadBooks } from '../scm/lib/houzs-perms';
import { signStatement } from './mcp/propertyOs';
import { o2Booked, o2PaidBack, type OwnerItem } from './o2-paid-back';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context, and an answer read before it is checked */
type Ctx = any;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;
type Env = { CONTS_SSO_SECRET?: string; PUBLIC_APP_URL?: string };
type Failed = { ok: false; status: number; reason: string };

export const SPLIT_AUDIENCE = 'pnl-rental-split';
/** The most months Property OS answers at once. */
const MAX_MONTHS = 12;

export const RENTAL_COLUMNS = ['ps', 'lt', 'lm', 'r2r'] as const;
export type RentalColumn = (typeof RENTAL_COLUMNS)[number];
/** Where a unit's month goes: its contract type's column, or none (own use, no contract). */
export type UnitPlace = RentalColumn | 'own' | 'none';
export const isColumn = (p: UnitPlace | undefined): p is RentalColumn => (RENTAL_COLUMNS as readonly string[]).includes(p ?? '');

const FIGURES = ['income', 'cleaning', 'utilities', 'additional', 'misc', 'ownerBase', 'topUp', 'rentBack', 'late'] as const;
export type ColumnFigures = Record<(typeof FIGURES)[number], number>;
/** A month as Property OS answers it (src/lib/rentalSplit.ts RentalSplit), with each unit's place. */
export type MonthSplit = {
  columns: Record<RentalColumn, ColumnFigures>;
  leftOut: { own: number; none: number };
  additional: Record<string, number>;
  o2: OwnerItem[];
  units: Record<string, UnitPlace>;
};

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);
const isSplit = (v: any): v is MonthSplit => isObject(v) && isObject(v.columns)
  && RENTAL_COLUMNS.every((k) => isObject(v.columns[k]) && FIGURES.every((f) => typeof v.columns[k][f] === 'number'))
  && typeof v.leftOut?.own === 'number' && typeof v.leftOut?.none === 'number' && isObject(v.additional) && Array.isArray(v.o2) && isObject(v.units);

const UNREADABLE: Failed = { ok: false, status: 502, reason: "The Unit report's answer could not be read." };

/** Asks Property OS for these months, for `email`: each month's answer, not yet checked. */
async function askPropertyOs(env: Env, email: string, ask: { months: readonly string[]; unitsOnly?: true }, fetcher: Fetcher): Promise<{ ok: true; months: Record<string, any> } | Failed> {
  const secret = env.CONTS_SSO_SECRET;
  const site = (env.PUBLIC_APP_URL ?? '').replace(/\/+$/, '');
  if (!secret || secret.length < 32 || !site) return { ok: false, status: 501, reason: 'The link to the Unit report is not set up on this environment.' };
  const statement = await signStatement(secret, { aud: SPLIT_AUDIENCE, email, exp: Date.now() + 45_000 });
  let res: Response;
  try {
    res = await fetcher(`${site}/api/supply-chain/pnl-rental-split`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ statement, ...ask }),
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
  return isObject(body?.months) ? { ok: true, months: body.months } : UNREADABLE;
}

/** One month's split. */
export async function askRentalSplit(env: Env, email: string, month: string, fetcher: Fetcher = fetch): Promise<{ ok: true; split: MonthSplit } | Failed> {
  const got = await askPropertyOs(env, email, { months: [month] }, fetcher);
  if (!got.ok) return got;
  const split = got.months[month];
  return isSplit(split) ? { ok: true, split } : UNREADABLE;
}

/** Each unit's place in each of the months: by month, then unit id. */
export async function askUnitPlaces(env: Env, email: string, months: readonly string[], fetcher: Fetcher = fetch): Promise<{ ok: true; places: Map<string, Record<string, UnitPlace>> } | Failed> {
  const places = new Map<string, Record<string, UnitPlace>>();
  for (let i = 0; i < months.length; i += MAX_MONTHS) {
    const part = months.slice(i, i + MAX_MONTHS);
    const got = await askPropertyOs(env, email, { months: part, unitsOnly: true }, fetcher);
    if (!got.ok) return got;
    for (const m of part) {
      if (!isObject(got.months[m]?.units)) return UNREADABLE;
      places.set(m, got.months[m].units);
    }
  }
  return { ok: true, places };
}

/** Where a line of the ledger goes: its unit's place that month, or in no column with no unit. */
export type LinePlace = UnitPlace | 'noUnit';
/** One's place, by its day and its unit; a unit Property OS does not know has no contract. */
export const placeOf = (places: ReadonlyMap<string, Record<string, UnitPlace>>, day: string, unitId: string | null): LinePlace =>
  (unitId ? places.get(day.slice(0, 7))?.[unitId] ?? 'none' : 'noUnit');

/** The person asking, by the email Property OS knows them by. */
export const askerEmail = (c: Ctx): string => String(c.get('houzsUser')?.email ?? '').trim().toLowerCase();
export const NO_EMAIL = { error: 'no_email', message: 'Your account has no email to ask the Unit report with.' };

export const rentalSplitHandler = async (c: Ctx): Promise<Response> => {
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const month = String(c.req.query('month') ?? '');
  if (!MONTH_RE.test(month)) return c.json({ error: 'bad_month', message: 'month must be YYYY-MM.' }, 400);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const email = askerEmail(c);
  if (!email) return c.json(NO_EMAIL, 403);
  const got = await askRentalSplit(c.env, email, month);
  if (!got.ok) return c.json({ error: 'unit_report', message: got.reason }, got.status);
  const { columns, leftOut, additional, o2, units } = got.split;
  const sb = c.get('supabase');
  const [from, to] = [`${month}-01`, monthEnd(month)];
  try {
    const [cleans, charges, back, booked] = await Promise.all([cleansIn(sb, from, to), chargesIn(sb, from, to), o2PaidBack(sb, co.companyId, o2), o2Booked(sb, co.companyId, from, to)]);
    const clean = cleaningChargeOf(cleans.filter((j) => j.unit_id != null && isColumn(units[j.unit_id])));
    const repairs = charges.filter((r) => r.source === 'repair');
    return c.json({
      month, columns, leftOut,
      cleaning: { internalSen: clean.chargeSen, cleans: clean.cleans, noCost: clean.noCost },
      /* At the Unit report's own amounts, so the two parts add up to its column. */
      repairsSen: repairs.reduce((n, r) => n + (additional[r.id ?? ''] ?? 0), 0),
      jobsSen: maintenanceChargeOf(charges.filter((r) => r.source !== 'repair')).chargeSen,
      paidBack: back.paidBack, o2Left: back.left, booked,
    });
  } catch (e) {
    return c.json({ error: 'load_failed', message: `What the engine adds to the Unit report could not be read: ${(e as Error).message}` }, 500);
  }
};
