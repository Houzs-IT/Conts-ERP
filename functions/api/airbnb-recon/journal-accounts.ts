import { type Env, all, one, run, json, fail, nowIso, audit } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { can } from '../../_lib/access';
import { hasPayoutJournals } from './journal';

/* The account each part of an Airbnb payout posts to (finance, 18 Dec 2026: 810-0030 "for all the rest first, then let me
   change it if anything afterwards"). key: bank, stay, host_fee, other, or an income type's id. Migration 0489. */

const SLOTS: Record<string, string> = { bank: 'Bank (the transfer)', stay: 'Reservations', host_fee: 'Host cancellation fees', other: 'Other Airbnb lines' };
const CODE = /^[0-9A-Z][0-9A-Z-]{1,19}$/;

/** GET /api/airbnb-recon/journal-accounts — each part and its account; income types by name. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!can(session, 'airbnbRecon', 'view')) return fail('FORBIDDEN', 'Your access does not include Airbnb reconciliation.', 403);
  if (!(await hasPayoutJournals(env))) return json({ ready: false, accounts: [], mayEdit: false });
  const [rows, types] = await Promise.all([
    all<{ key: string; account_code: string; updated_at: string }>(env, `SELECT key, account_code, updated_at FROM airbnb_journal_accounts`),
    all<{ id: string; name: string; parent_id: string | null; sort_order: number }>(env, `SELECT id, name, parent_id, sort_order FROM airbnb_income_types ORDER BY sort_order, name`),
  ]);
  const code = new Map(rows.map(r => [r.key, r.account_code]));
  const accounts = [
    ...Object.entries(SLOTS).map(([key, name]) => ({ key, name, accountCode: code.get(key) ?? null })),
    ...types.map(t => ({ key: t.id, name: `Company income: ${t.name}`, accountCode: code.get(t.id) ?? null })),
  ];
  return json({ ready: true, accounts, mayEdit: can(session, 'airbnbRecon', 'full') });
};

/** POST /api/airbnb-recon/journal-accounts { key, accountCode } — change one. Full access only. Entries already posted
 *  keep their accounts. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!can(session, 'airbnbRecon', 'full')) return fail('FORBIDDEN', 'Only people with full access to Airbnb reconciliation change its accounts.', 403);
  if (!(await hasPayoutJournals(env))) return fail('NOT_READY', 'Airbnb journal entries are not set up on this database yet (migration 0489).', 503);
  const b = await request.json<{ key?: unknown; accountCode?: unknown }>().catch(() => null);
  const key = typeof b?.key === 'string' ? b.key.trim() : '';
  const accountCode = typeof b?.accountCode === 'string' ? b.accountCode.trim().toUpperCase() : '';
  const known = key in SLOTS || !!(await one<{ id: string }>(env, `SELECT id FROM airbnb_income_types WHERE id = ?`, key));
  if (!known) return fail('NOT_FOUND', 'That part of a payout is not on the list. Reload the page.', 404);
  if (!CODE.test(accountCode)) return fail('VALIDATION', 'Give an account code, e.g. 810-0030.', 422, { accountCode: 'Give an account code.' });
  const before = await one<{ account_code: string }>(env, `SELECT account_code FROM airbnb_journal_accounts WHERE key = ?`, key);
  await run(env, `INSERT INTO airbnb_journal_accounts (key, account_code, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET account_code = EXCLUDED.account_code, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at`,
    key, accountCode, session.userId, nowIso());
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'airbnb_recon.journal_account', entityTable: 'airbnb_journal_accounts', entityId: key,
    before: { accountCode: before?.account_code ?? null }, after: { accountCode } });
  return json({ ok: true, key, accountCode });
};
