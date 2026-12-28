// ----------------------------------------------------------------------------
// Conts only: a stay's money in the months the guest stayed (chew, 21 Dec 2026: "收入还是要跟着payout，但是哪一个月还是要跟着他租的晚上
// cut off", and that the system does it: "要，自动搬"). How much is what was paid, which month is the nights. A payout of Airbnb's
// or Booking.com's, or money received for a direct booking, stays booked on the day it came in. What is for nights in another
// month is moved there by entries of its own (source STM), each on its month's last day, future months too:
//   Dr 550-00x0 / Cr 472-0000   in the month the money was booked
//   Dr 472-0000 / Cr 550-00x0   in the month of the nights
// on the account, unit and team the money is on, each line naming its booking. So 472-0000 lists, booking by booking, what is
// received for nights still to come (credit) and the nights stayed that are paid later (debit), and each booking's comes to nil.
//
// The bookings, their money and their nights are read from public.conts_stay_income (migration 0555), what was moved before
// among them. Only the difference is booked: sent twice, nothing; a payout taken back, a stay changed or cancelled, or an
// entry somebody reversed, and the next run puts it right. Nothing here touches a bank account, a payout's entry or a lock.
// When it runs: stay-months-routes.ts.
// ----------------------------------------------------------------------------
import { addMonths, monthEnd } from '../acc/dashboard';
import { countsInTheBooks } from '../acc/reversal-pairs';
import type { RuleLine } from '../acc/rules';
import { paginateAll } from '../scm/lib/paginate-all';
import { refOf, type Standing } from './owner-invoices';
import { book } from './planned-entries';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in conts/ */
export const STAY_SOURCE = 'STM';
/** STAYS PAID IN ANOTHER MONTH: where a part stands between the two months. */
export const BETWEEN = '472-0000';
/** Where a stay's money is booked: Airbnb, Booking.com, direct bookings. */
export const STAY_ACCOUNTS: readonly string[] = ['550-0010', '550-0020', '550-0040'];
/** The first month in the books: nights before it stay in the month they were paid. */
const BOOKS_FROM = '2026-09';
const WORDS: Record<string, string> = { airbnb: 'Reservation', booking_com: 'Booking.com', direct: 'Direct booking' };

/** A booking's money of one month on one account, unit and team, and its stay. `movedSen`: what entries made here have put into
 *  that month, below zero what they took out. `from`, `to`: the stay's days in that unit, all of it unless the guest moved. */
export type StayMoney = {
  channel: string; code: string; unitId: string | null; account: string; teamId: string | null; month: string; bookedSen: number; movedSen: number;
  counted: boolean; checkIn: string; checkOut: string; from: string; to: string; hostSen: number;
};
/** What entries should have moved into a month of a booking, unit, account and team (`wantSen`), and what they have. */
export type Moved = { money: StayMoney; month: string; wantSen: number; hasSen: number };

const nights = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

/** The first `paidSen` of a stay's money, by month. It pays the nights in order, each worth its share of the host payout, or of
 *  what was paid when that is more: a part paid later is for the nights after, and once all is paid each month has its nights'
 *  share, as on the Unit report. */
function byNight(paidSen: number, s: StayMoney): Map<string, number> {
  const out = new Map<string, number>();
  if (paidSen <= 0) return out;
  const all = nights(s.from, s.to), worth = Math.max(paidSen, Math.round((s.hostSen * all) / nights(s.checkIn, s.checkOut)));
  let before = 0;
  for (let month = s.from.slice(0, 7); before < paidSen; month = addMonths(month, 1)) {
    const next = `${addMonths(month, 1)}-01`;
    const upTo = Math.min(paidSen, Math.round((worth * nights(s.from, next < s.to ? next : s.to)) / all));
    out.set(month, upTo - before);
    before = upTo;
  }
  return out;
}

/** What has to be moved, of all of it. A cancelled stay's money, and what is for nights more than a month before it came, stay
 *  where they were booked: the Unit report leaves the first out, and counts a late change in the month it is made. */
export function stayMoves(rows: readonly StayMoney[]): Moved[] {
  const moved = new Map<string, Moved>(), stays = new Map<string, StayMoney[]>();
  const at = (r: StayMoney, month: string): Moved => {
    const key = [r.channel, r.code, r.unitId, r.account, r.teamId, month].join('|');
    const m = moved.get(key) ?? { money: r, month, wantSen: 0, hasSen: 0 };
    moved.set(key, m);
    return m;
  };
  for (const r of rows) {
    at(r, r.month).hasSen += r.movedSen;
    if (!r.counted) continue;
    const stay = [r.channel, r.code, r.from, r.to].join('|');
    stays.set(stay, [...(stays.get(stay) ?? []), r]);
  }
  const order = (r: StayMoney): string => [r.month, r.unitId, r.account, r.teamId].join('|');
  for (const paid of stays.values()) {
    let sum = 0;
    for (const r of paid.sort((a, b) => order(a).localeCompare(order(b)))) {
      const was = byNight(sum, r), now = byNight(sum + r.bookedSen, r);
      sum += r.bookedSen;
      for (const month of new Set([...was.keys(), ...now.keys()])) {
        if (month === r.month || month < BOOKS_FROM || month < addMonths(r.month, -1)) continue;
        const sen = (now.get(month) ?? 0) - (was.get(month) ?? 0);
        at(r, month).wantSen += sen;
        at(r, r.month).wantSen -= sen;
      }
    }
  }
  return [...moved.values()].filter((m) => m.wantSen !== 0 || m.hasSen !== 0);
}

/** Every booking with nights or money in more than one month, of the last months. */
export async function stayMoney(db: any): Promise<StayMoney[]> {
  const read = await paginateAll<Record<string, any>>((from, to) => db.schema('public').from('conts_stay_income')
    .select('channel, code, unit_id, account_code, sub_department_id, month, booked_sen, moved_sen, counted, check_in, check_out, from_day, to_day, host_sen')
    .order('code').order('month').order('unit_id').order('account_code').order('sub_department_id').range(from, to));
  if (read.error) throw new Error(`stays: ${read.error.message}`);
  return (read.data ?? []).map((r) => ({
    channel: r.channel, code: r.code, unitId: r.unit_id ?? null, account: r.account_code, teamId: r.sub_department_id ?? null, month: r.month, bookedSen: Number(r.booked_sen), movedSen: Number(r.moved_sen),
    counted: r.counted === true, checkIn: r.check_in, checkOut: r.check_out, from: r.from_day, to: r.to_day, hostSen: Number(r.host_sen),
  }));
}

/** The next free number of a month's entries, `STM-2026-11-3`: one is never used again, reversed or not. */
async function nextDocNo(db: any, companyId: number, month: string): Promise<string> {
  const under = `${STAY_SOURCE}-${month}-`;
  const read = await paginateAll<{ source_doc_no: string }>((from, to) => db.from('journal_entries').select('source_doc_no').eq('company_id', companyId).eq('source_type', STAY_SOURCE)
    .like('source_doc_no', `${under}%`).order('source_doc_no').range(from, to));
  if (read.error) throw new Error(`journal entries: ${read.error.message}`);
  return `${under}${Math.max(0, ...(read.data ?? []).map((e) => Number(e.source_doc_no.slice(under.length)) || 0)) + 1}`;
}

function linesOf({ money: m, wantSen, hasSen }: Moved): RuleLine[] {
  const sen = Math.abs(wantSen - hasSen), into = wantSen > hasSen;
  const tags = { department: 'rental' as const, subDepartmentId: m.teamId, unitId: m.unitId, notes: `${WORDS[m.channel]}: ${m.code}${m.checkIn ? ` · stay ${m.checkIn} to ${m.checkOut}` : ''}` };
  const [income, between] = [{ accountCode: m.account, ...tags }, { accountCode: BETWEEN, ...tags }];
  return into ? [{ ...between, debitSen: sen, creditSen: 0 }, { ...income, debitSen: 0, creditSen: sen }] : [{ ...income, debitSen: sen, creditSen: 0 }, { ...between, debitSen: 0, creditSen: sen }];
}

/** Books what is not moved yet, an entry for each month it touches. `tx` is a transaction; throws, so that nothing of it stays,
 *  when the ledger refuses one. */
export async function saveStays(tx: any, companyId: number): Promise<void> {
  const open = stayMoves(await stayMoney(tx)).filter((m) => m.wantSen !== m.hasSen);
  for (const month of [...new Set(open.map((m) => m.month))].sort()) {
    await book(tx, companyId, STAY_SOURCE, {
      docNo: await nextDocNo(tx, companyId, month), entryDate: monthEnd(month), narration: `Stays paid in another month: ${month} by the nights stayed`,
      lines: open.filter((m) => m.month === month).flatMap(linesOf),
    });
  }
}

/** How a month stands: what its income was given, less what was taken out of it, and what of `moves` is not in the books yet. */
export async function stayStanding(db: any, companyId: number, moves: readonly Moved[], month: string): Promise<Standing> {
  const day = monthEnd(month), sums = new Map<string | null, number>();
  const read = await paginateAll<Record<string, any>>((from, to) => db.from('v_gl_entries').select('unit_id, debit_sen, credit_sen, posted, reversed, reversed_by_je')
    .eq('company_id', companyId).eq('source_type', STAY_SOURCE).in('account_code', [...STAY_ACCOUNTS]).gte('entry_date', `${month}-01`).lte('entry_date', day).order('line_id').range(from, to));
  if (read.error) throw new Error(`ledger: ${read.error.message}`);
  const add = (unitId: string | null, sen: number) => sums.set(unitId, (sums.get(unitId) ?? 0) + sen);
  const booked = (read.data ?? []).filter(countsInTheBooks), open = moves.filter((m) => m.month === month && m.wantSen !== m.hasSen);
  for (const l of booked) add(l.unit_id ?? null, Number(l.credit_sen) - Number(l.debit_sen));
  for (const m of open) add(m.money.unitId, m.wantSen - m.hasSen);
  const units = [...sums.values()].filter((sen) => sen !== 0);
  const state = open.length > 0 ? (booked.length > 0 ? 'changed' : 'missing') : units.length > 0 ? 'recorded' : 'none';
  return { kind: 'STAY', ref: refOf('STAY', day), day, state, invoice: null, units: units.length, totalSen: units.reduce((n, sen) => n + sen, 0), message: null };
}
