// ----------------------------------------------------------------------------
// Conts only: when stays' money goes to the months the guests stayed (stay-months.ts). Every run brings every month in line:
//   POST /stay-months  { month?, check? } -> { kinds: Standing[] }     forwarded calls, office staff
//        from Property OS once Airbnb payouts were booked, and with a month's Make final or Record in the books
//        (functions/_lib/ownerLedger.ts). `month`: how that one stands, for the Unit report; with `check` nothing is written
//   moveStays   once Booking.com payouts were booked (scm/routes/accounting-bank.ts)
//   staysAfter  once a receipt for a stay was saved, changed or voided (scm/routes/receipts.ts)
// ----------------------------------------------------------------------------
import { MONTH_RE } from '../acc/dashboard';
import { deferScmAfterCommit } from '../scm/lib/pg-supabase-transaction';
import { BadCall, inTurn, readCall } from './owner-ledger-routes';
import { saveStays, STAY_ACCOUNTS, stayMoney, stayMoves, stayStanding, type Moved } from './stay-months';

/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context, untyped as in the routes it sits beside */
export async function stayMonthsHandler(c: any): Promise<Response> {
  const got = await readCall(c, (b) => {
    if (b.month != null && !MONTH_RE.test(String(b.month))) throw new BadCall('The month is not one.');
    return b.month == null ? null : String(b.month);
  });
  if ('no' in got) return got.no;
  const { call: month, raw, companyId } = got, sb = c.get('supabase');
  const standing = async (db: any, moves: readonly Moved[]) => ({ kinds: month ? [await stayStanding(db, companyId, moves, month)] : [] });
  if (raw.check !== true) return inTurn(c, async (tx) => { await saveStays(tx, companyId); return standing(tx, []); });
  try { return c.json(await standing(sb, stayMoves(await stayMoney(sb)))); } catch (e) { return c.json({ error: 'read_failed', message: (e as Error).message }, 500); }
}

/** After stays' money was booked here: in a transaction of its own, so what was booked stands when this cannot be done. It is
 *  then logged, and done with the next one or the month's Make final. */
export async function moveStays(c: any, companyId: number): Promise<void> {
  const res = await inTurn(c, async (tx) => { await saveStays(tx, companyId); return {}; });
  // eslint-disable-next-line no-console
  if (!res.ok) console.error('[stay-months] nothing moved:', (await res.text()).slice(0, 300));
}

/** The same, once the receipt being saved is. `accounts`: those a new one books on; an edit or a void may take a stay's money away. */
export function staysAfter(c: any, companyId: number, accounts: readonly string[] = STAY_ACCOUNTS): void {
  if (accounts.some((a) => STAY_ACCOUNTS.includes(a))) deferScmAfterCommit(c, () => moveStays(c, companyId));
}

export function stayMonthRoutes(r: { post: (p: string, h: (c: any) => Promise<Response>) => unknown }): void {
  r.post('/stay-months', stayMonthsHandler);
}
