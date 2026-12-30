import { type Env, afterResponse, all, one, run, json, fail, mytToday, nowIso, audit } from '../../_lib/db';
import { requireSession, hasColumn, type Session } from '../../_lib/auth';
import { can } from '../../_lib/access';
import { recordStays } from '../../_lib/ownerLedger';
import { forwardClaims } from '../../_lib/claimsForward';
import { journalFor, type JournalAccounts, type JournalResult, type UnitShare } from '../../_lib/airbnbJournal';
import { COUNTED_STATES, type Line } from '../../_lib/airbnbRecon';
import type { PayoutBreakdown } from '../../_lib/airbnbPayouts';
import { MOVE_INSIDE, movesReadyIn } from '../../_lib/unitMoves';
import { hasIncomeTypes, loadIncomeTypes } from './income-types';
import { PAYOUT_COLS, hasAirbnbRecon, loadMonth, payoutBreakdowns, type PayoutRow, type RecordedRow } from './index';

/* The journal entry for one Airbnb payout (finance, 18 Dec 2026: "i want a function to create a journal entry based on
   the payout breakdown"). Only for a payout whose every line is settled ("only allowed to create journal after every
   breakdown is settled"); one line per booking ("choose option 2"); dated on the payout date ("payout date should be
   the same as bank arrival date"). The breakdown is worked out again here from fresh figures, never taken from the
   page. The entry is posted in the books (the engine, source ABNB), once per payout: the payout's key names it, so
   asking twice gives the same entry. Accounts: airbnb_journal_accounts (migration 0503; journal-accounts.ts).
   The system makes it by itself (finance, 21 Dec 2026: "只要银行对了，或者说他们记录到的，就应该会自动记录了吧"): once a
   payout is settled, the next confirm or upload in its month posts it (postSettledPayouts), as its maker; the button
   stays for one that has to go at once. Only payouts from 1 November 2026: October's are in AutoCount's books.
   Each booking's line names its unit (unitSharesOf; airbnbJournal.ts). Then what is for nights in another month goes there
   (ownerLedger.ts recordStays). */

/** The first day the books take Airbnb payouts from (finance, 21 Dec 2026): October's are in AutoCount's books. */
export const FIRST_PAYOUT_DAY = '2026-11-01';

export const hasPayoutJournals = (env: Env) => hasColumn(env, 'airbnb_payout_journals', 'payout_key');

export interface PayoutJournalRow { payout_key: string; doc_no: string; je_no: string; total_sen: number; posted_at: string; posted_by: string | null }

/** The books' document number for a payout: its date and a hash of its key (the same whenever its file is uploaded). */
export async function journalDocNo(txnDate: string, dedupeKey: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(dedupeKey)));
  return `ABNB-${txnDate}-${[...hash.slice(0, 6)].map(b => b.toString(16).padStart(2, '0')).join('')}`;
}

export async function loadJournalAccounts(env: Env): Promise<Record<string, string>> {
  const rows = await all<{ key: string; account_code: string }>(env, `SELECT key, account_code FROM airbnb_journal_accounts`);
  return Object.fromEntries(rows.map(r => [r.key, r.account_code]));
}

const nightsBetween = (from: string, to: string) => Math.max(0, Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 864e5));

/** Each booking's units and the nights spent in each, by confirmation code, for its lines: the unit its counted stays
 *  are on (or, for a booking with none counted, any of its stays), and for a guest who moved part-way (migration
 *  0450h; unitMoves.ts) the unit left and the unit moved to, each with its own nights. A code the system does not hold
 *  is left out: its line names no unit. */
export async function unitSharesOf(env: Env, lines: readonly Line[], codes: readonly string[]): Promise<Record<string, UnitShare[]>> {
  const want = new Set(codes);
  const stays = lines.filter(l => want.has(l.code)).flatMap(l => {
    const counted = l.stays.filter(s => COUNTED_STATES.includes(s.state));
    return (counted.length ? counted : l.stays).map(s => ({ code: l.code, s }));
  });
  const moves = new Map<string, { movedOn: string; fromId: string; from: string; toId: string; to: string }>();
  if (stays.length && await movesReadyIn(env)) {
    const rows = await all<{ reservation_id: string; moved_on: string; from_unit_id: string; to_unit_id: string; from_unit: string | null; to_unit: string | null }>(env, `
      SELECT mv.reservation_id, mv.moved_on::text AS moved_on, mv.from_unit_id, mv.to_unit_id,
             COALESCE(NULLIF(fu.unit_code, ''), fu.unit_number) AS from_unit, COALESCE(NULLIF(tu.unit_code, ''), tu.unit_number) AS to_unit
      FROM reservation_unit_moves mv JOIN reservations r ON r.id = mv.reservation_id
      LEFT JOIN units fu ON fu.id = mv.from_unit_id LEFT JOIN units tu ON tu.id = mv.to_unit_id
      WHERE mv.reservation_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND ${MOVE_INSIDE}`, JSON.stringify(stays.map(x => x.s.id)));
    for (const m of rows) moves.set(m.reservation_id, { movedOn: m.moved_on, fromId: m.from_unit_id, from: m.from_unit ?? m.from_unit_id, toId: m.to_unit_id, to: m.to_unit ?? m.to_unit_id });
  }
  const out: Record<string, UnitShare[]> = {};
  for (const { code, s } of stays) {
    const list = (out[code] ??= []);
    const add = (unitId: string, unit: string, nights: number) => {
      const had = list.find(x => x.unitId === unitId);
      if (had) had.nights += nights; else list.push({ unitId, unit, nights });
    };
    const m = moves.get(s.id);
    if (m) {
      add(m.fromId, m.from, nightsBetween(s.checkIn, m.movedOn));
      add(m.toId, m.to, nightsBetween(m.movedOn, s.checkOut));
    } else add(s.unitId, s.unit, nightsBetween(s.checkIn, s.checkOut));
  }
  return out;
}

/** What a month's payouts need for their entries, read once: the reconciliation, the breakdowns, the accounts. */
async function monthOf(env: Env, month: string) {
  const { recon } = await loadMonth(env, month, mytToday());
  const [decisions, recorded, rows, accounts, types] = await Promise.all([
    all<{ code: string }>(env, `SELECT code FROM airbnb_recon_decisions WHERE month = ?`, month),
    all<RecordedRow>(env, `SELECT code, transaction_ids, type_id, sub_type_id, amount FROM airbnb_company_income WHERE month = ?`, month),
    all<PayoutRow>(env, `SELECT ${PAYOUT_COLS} FROM airbnb_transactions WHERE month = ?`, month),
    loadJournalAccounts(env),
    loadIncomeTypes(env),
  ]);
  return {
    lines: recon.lines, rows, accounts: accounts as JournalAccounts,
    breakdowns: payoutBreakdowns(rows, recon.lines, decisions, recorded),
    names: Object.fromEntries(types.map(t => [t.id, t.name])) as Record<string, string>,
  };
}

const codesOf = (bs: readonly (PayoutBreakdown | undefined)[]) => [...new Set(bs.flatMap(b => b?.parts ?? []).map(x => x.code).filter((c): c is string => !!c))];

/** A payout's entry as it would be posted, or why not yet. `units`: its bookings' units (unitSharesOf). */
function entryOf(p: PayoutRow, b: PayoutBreakdown | undefined, m: Awaited<ReturnType<typeof monthOf>>, units: Record<string, UnitShare[]>): JournalResult {
  if (p.txn_date < FIRST_PAYOUT_DAY) return { ok: false, reason: 'Payouts before 1 November 2026 are in AutoCount’s books already.' };
  if (!b) return { ok: false, reason: 'This payout’s lines are not known yet: upload its Airbnb file again.' };
  return journalFor({ paidOut: Number(p.paid_out), txnDate: p.txn_date }, b, m.accounts, m.names, units);
}

/** The payout, its entry's lines as they would be posted (or why not yet), and the entry already made for it. */
async function plan(env: Env, payoutId: string) {
  const p = await one<PayoutRow & { month: string }>(env, `SELECT ${PAYOUT_COLS}, month FROM airbnb_transactions WHERE id = ? AND type = 'Payout'`, payoutId);
  if (!p) return null;
  const done = await one<PayoutJournalRow>(env, `SELECT payout_key, doc_no, je_no, total_sen, posted_at, posted_by FROM airbnb_payout_journals WHERE payout_key = ?`, p.dedupe_key);
  const m = await monthOf(env, p.month);
  const b = m.breakdowns.get(p.id);
  const entry = entryOf(p, b, m, await unitSharesOf(env, m.lines, codesOf([b])));
  return { p, done, entry, docNo: await journalDocNo(p.txn_date, p.dedupe_key) };
}

/** Posts the payout's entry in the books on the person's behalf and records it. A refusal is returned as it came. */
async function postEntry(env: Env, session: Session, p: PayoutRow & { month: string }, docNo: string, lines: Extract<JournalResult, { ok: true }>['lines'], auto: boolean):
  Promise<{ ok: true; jeNo: string; totalSen: number; status: string } | { ok: false; res: Response }> {
  const res = await forwardClaims(env, session, 'POST', '/airbnb-journals', {
    docNo, entryDate: p.txn_date, narration: `Airbnb payout ${p.txn_date}`,
    lines: lines.map(l => ({ accountCode: l.accountCode, debitSen: l.debitSen, creditSen: l.creditSen, notes: l.notes, unitId: l.unitId })),
  });
  if (!res.ok) return { ok: false, res };
  const out = await res.json<{ jeNo: string; jeId: string | null; totalSen: number; status: string }>();
  const at = nowIso();
  await run(env, `INSERT INTO airbnb_payout_journals (payout_key, month, doc_no, je_no, je_id, total_sen, posted_by, posted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (payout_key) DO NOTHING`,
    p.dedupe_key, p.month, docNo, out.jeNo, out.jeId ?? null, out.totalSen, session.userId, at);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'airbnb_recon.payout_journal', entityTable: 'airbnb_transactions', entityId: p.id,
    after: { docNo, jeNo: out.jeNo, totalSen: out.totalSen, date: p.txn_date, lines: lines.length, ...(auto ? { auto: true } : {}) } });
  return { ok: true, jeNo: out.jeNo, totalSen: out.totalSen, status: out.status };
}

/** Every settled payout of the month from 1 November 2026 with no entry yet, posted, oldest first, at most `limit`
 *  (the rest at the next confirm or upload, or one by one from the payout). For after a confirm or an upload, once the
 *  answer has gone (db.ts afterResponse). A payout not ready, or one the books refuse, is skipped; it stops when the
 *  books cannot be reached or the person may not post. */
export async function postSettledPayouts(env: Env, session: Session, month: string, limit = 20): Promise<{ posted: number; left: number }> {
  if (!(await hasAirbnbRecon(env)) || !(await hasIncomeTypes(env)) || !(await hasPayoutJournals(env))) return { posted: 0, left: 0 };
  if (`${month}-31` < FIRST_PAYOUT_DAY) return { posted: 0, left: 0 };
  const m = await monthOf(env, month);
  const made = new Set((await all<{ payout_key: string }>(env, `
    SELECT payout_key FROM airbnb_payout_journals WHERE payout_key IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
    JSON.stringify(m.rows.filter(r => r.type === 'Payout').map(r => r.dedupe_key)))).map(r => r.payout_key));
  const due = m.rows
    .filter(r => r.type === 'Payout' && r.txn_date >= FIRST_PAYOUT_DAY && !made.has(r.dedupe_key) && m.breakdowns.get(r.id)?.settled)
    .sort((a, b) => a.txn_date.localeCompare(b.txn_date) || a.id.localeCompare(b.id));
  const batch = due.slice(0, limit);
  const units = await unitSharesOf(env, m.lines, codesOf(batch.map(p => m.breakdowns.get(p.id))));
  let posted = 0;
  for (const p of batch) {
    const entry = entryOf(p, m.breakdowns.get(p.id), m, units);
    if (!entry.ok) continue;
    const out = await postEntry(env, session, { ...p, month }, await journalDocNo(p.txn_date, p.dedupe_key), entry.lines, true);
    if (!out.ok) {
      // This entry's own refusal (400, 409): the next payouts still go. Anything else (no access, the books down): stop.
      console.error('Airbnb payout journal refused', p.id, out.res.status);
      if (out.res.status === 400 || out.res.status === 409) continue;
      break;
    }
    posted++;
  }
  if (posted) await recordStays(env, session);
  return { posted, left: due.length - posted };
}

async function ready(env: Env): Promise<Response | null> {
  if (!(await hasAirbnbRecon(env)) || !(await hasIncomeTypes(env)) || !(await hasPayoutJournals(env))) {
    return fail('NOT_READY', 'Airbnb journal entries are not set up on this system yet.', 503);
  }
  return null;
}

/** GET /api/airbnb-recon/journal?payoutId= — the entry as it would be posted, or why not yet, and the one made. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!can(session, 'airbnbRecon', 'view')) return fail('FORBIDDEN', 'Your access does not include Airbnb reconciliation.', 403);
  const notReady = await ready(env);
  if (notReady) return notReady;
  const got = await plan(env, new URL(request.url).searchParams.get('payoutId') ?? '');
  if (!got) return fail('NOT_FOUND', 'That payout is gone. Reload the page.', 404);
  const { p, done, entry, docNo } = got;
  return json({
    payoutId: p.id, date: p.txn_date, paidOut: Number(p.paid_out), docNo,
    journal: done ? { jeNo: done.je_no, totalSen: Number(done.total_sen), postedAt: done.posted_at } : null,
    ready: entry.ok, reason: entry.ok ? null : entry.reason, lines: entry.ok ? entry.lines : [],
    mayPost: can(session, 'airbnbRecon', 'edit'),
  });
};

/** POST /api/airbnb-recon/journal { payoutId } — post the payout's entry in the books. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!can(session, 'airbnbRecon', 'edit')) return fail('FORBIDDEN', 'Making the journal entry needs edit access to Airbnb reconciliation.', 403);
  const notReady = await ready(env);
  if (notReady) return notReady;
  const b = await request.json<{ payoutId?: unknown }>().catch(() => null);
  const got = await plan(env, typeof b?.payoutId === 'string' ? b.payoutId : '');
  if (!got) return fail('NOT_FOUND', 'That payout is gone. Reload the page.', 404);
  const { p, done, entry, docNo } = got;
  if (done) return json({ ok: true, jeNo: done.je_no, totalSen: Number(done.total_sen), status: 'already_posted' });
  if (!entry.ok) return fail('NOT_READY_TO_POST', entry.reason, 409);
  const out = await postEntry(env, session, p, docNo, entry.lines, false);
  if (!out.ok) return out.res;
  void afterResponse(waitUntil, () => recordStays(env, session));
  return json({ ok: true, jeNo: out.jeNo, totalSen: out.totalSen, status: out.status });
};
