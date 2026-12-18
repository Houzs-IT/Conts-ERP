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
// LM (listing management) is not here: the page reads it from the ledger (550-0060 Long Term Income).
//
// Asked server to server, signed with the single sign-on secret both servers hold, for the person asking (by email).
// Property OS answers only if that person is active and may open the Unit report there; here they must also be able
// to read the financial statements, as for every P&L.
// ----------------------------------------------------------------------------
import { canReadBooks } from '../scm/lib/houzs-perms';
import { signStatement } from './mcp/propertyOs';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context, untyped throughout the acc layer */
type Ctx = any;
type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const SPLIT_AUDIENCE = 'pnl-rental-split';

export type RentalSplit = {
  ps: { income: number; units: number };
  lt: { income: number; cost: number; units: number };
  r2r: { income: number; cost: number; units: number };
};

export type SplitAnswer = { ok: true; split: RentalSplit } | { ok: false; status: number; reason: string };

const isSplit = (v: any): v is RentalSplit =>
  !!v && typeof v.ps?.income === 'number' && typeof v.lt?.income === 'number' && typeof v.lt?.cost === 'number'
  && typeof v.r2r?.income === 'number' && typeof v.r2r?.cost === 'number';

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
  const split = body?.months?.[month];
  if (!isSplit(split)) return { ok: false, status: 502, reason: "The Unit report's answer could not be read." };
  return { ok: true, split };
}

export const rentalSplitHandler = async (c: Ctx): Promise<Response> => {
  if (!canReadBooks(c)) return c.json({ error: "You don't have permission to read the financial statements." }, 403);
  const month = String(c.req.query('month') ?? '');
  if (!MONTH.test(month)) return c.json({ error: 'bad_month', message: 'month must be YYYY-MM.' }, 400);
  const email = String(c.get('houzsUser')?.email ?? '').trim().toLowerCase();
  if (!email) return c.json({ error: 'no_email', message: 'Your account has no email to ask the Unit report with.' }, 403);
  const got = await askRentalSplit(c.env, email, month);
  if (!got.ok) return c.json({ error: 'unit_report', message: got.reason }, got.status);
  return c.json({ month, ...got.split });
};
