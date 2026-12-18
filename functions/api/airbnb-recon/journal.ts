import { type Env, all, one, run, json, fail, mytToday, nowIso, audit } from '../../_lib/db';
import { requireSession, hasColumn } from '../../_lib/auth';
import { can } from '../../_lib/access';
import { forwardClaims } from '../../_lib/claimsForward';
import { journalFor, type JournalAccounts } from '../../_lib/airbnbJournal';
import { hasIncomeTypes, loadIncomeTypes } from './income-types';
import { PAYOUT_COLS, hasAirbnbRecon, loadMonth, payoutBreakdowns, type PayoutRow, type RecordedRow } from './index';

/* The journal entry for one Airbnb payout (finance, 18 Dec 2026: "i want a function to create a journal entry based on
   the payout breakdown"). Only for a payout whose every line is settled ("only allowed to create journal after every
   breakdown is settled"); one line per booking ("choose option 2"); dated on the payout date ("payout date should be
   the same as bank arrival date"). The breakdown is worked out again here from fresh figures, never taken from the
   page. The entry is posted in the books (the engine, source ABNB), once per payout: the payout's key names it, so
   asking twice gives the same entry. Accounts: airbnb_journal_accounts (migration 0489; journal-accounts.ts). */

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

/** The payout, its entry's lines as they would be posted (or why not yet), and the entry already made for it. */
async function plan(env: Env, payoutId: string) {
  const p = await one<PayoutRow & { month: string }>(env, `SELECT ${PAYOUT_COLS}, month FROM airbnb_transactions WHERE id = ? AND type = 'Payout'`, payoutId);
  if (!p) return null;
  const done = await one<PayoutJournalRow>(env, `SELECT payout_key, doc_no, je_no, total_sen, posted_at, posted_by FROM airbnb_payout_journals WHERE payout_key = ?`, p.dedupe_key);
  const { recon } = await loadMonth(env, p.month, mytToday());
  const [decisions, recorded, rows, accounts, types] = await Promise.all([
    all<{ code: string }>(env, `SELECT code FROM airbnb_recon_decisions WHERE month = ?`, p.month),
    all<RecordedRow>(env, `SELECT code, transaction_ids, type_id, sub_type_id, amount FROM airbnb_company_income WHERE month = ?`, p.month),
    all<PayoutRow>(env, `SELECT ${PAYOUT_COLS} FROM airbnb_transactions WHERE month = ?`, p.month),
    loadJournalAccounts(env),
    loadIncomeTypes(env),
  ]);
  const b = payoutBreakdowns(rows, recon.lines, decisions, recorded).get(p.id);
  const names = Object.fromEntries(types.map(t => [t.id, t.name]));
  const entry = b ? journalFor({ paidOut: Number(p.paid_out), txnDate: p.txn_date }, b, accounts as JournalAccounts, names)
    : { ok: false as const, reason: 'This payout’s lines are not known yet: upload its Airbnb file again.' };
  return { p, done, entry, docNo: await journalDocNo(p.txn_date, p.dedupe_key) };
}

async function ready(env: Env): Promise<Response | null> {
  if (!(await hasAirbnbRecon(env)) || !(await hasIncomeTypes(env)) || !(await hasPayoutJournals(env))) {
    return fail('NOT_READY', 'Airbnb journal entries are not set up on this database yet (migration 0489).', 503);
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
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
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

  const res = await forwardClaims(env, session, 'POST', '/airbnb-journals', {
    docNo, entryDate: p.txn_date, narration: `Airbnb payout ${p.txn_date}`,
    lines: entry.lines.map(l => ({ accountCode: l.accountCode, debitSen: l.debitSen, creditSen: l.creditSen, notes: l.notes })),
  });
  if (!res.ok) return res;
  const out = await res.json<{ jeNo: string; jeId: string | null; totalSen: number; status: string }>();
  const at = nowIso();
  await run(env, `INSERT INTO airbnb_payout_journals (payout_key, month, doc_no, je_no, je_id, total_sen, posted_by, posted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (payout_key) DO NOTHING`,
    p.dedupe_key, p.month, docNo, out.jeNo, out.jeId ?? null, out.totalSen, session.userId, at);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'airbnb_recon.payout_journal', entityTable: 'airbnb_transactions', entityId: p.id,
    after: { docNo, jeNo: out.jeNo, totalSen: out.totalSen, date: p.txn_date, lines: entry.lines.length } });
  return json({ ok: true, jeNo: out.jeNo, totalSen: out.totalSen, status: out.status });
};
