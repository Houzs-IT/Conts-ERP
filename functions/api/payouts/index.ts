import { type Env, all, one, run, json, fail, audit, nowIso, mytToday, transaction } from '../../_lib/db';
import { rmText } from '../../_lib/format';
import { auditMany } from '../../_lib/history';
import { requireSession } from '../../_lib/auth';
import { idList } from '../../_lib/idList';
import { notify, notifyUsers } from '../../_lib/notify';
import { refOf } from '../../_lib/ops';
import { bankAccountsReady, extraLast4Sql } from '../../_lib/ownerBank';
import { statementsPaidBy } from '../../_lib/ownersOwed';

// 'cancelled': the payout of a statement unlocked before it was paid (owner statement close part 3, migration 0321). It
// counts in neither the money still to pay nor the money paid.
const STATES = ['failed', 'pending', 'processing', 'paid', 'cancelled'];
const CANCELLED = 'That payout was cancelled: its statement was unlocked, or paid on the Unit report.';
const METHOD_LABEL: Record<string, string> = { bank_transfer: 'Bank transfer', ibg: 'IBG', duitnow: 'DuitNow' };

/** GET /api/payouts?state=&period=YYYY-MM&q=&ownerId=&ids=&page=&pageSize=
 *  Attention order (failed, pending, processing, then paid newest first, then cancelled), a page at a time, with counts per
 *  state and the amount still outstanding for the whole filter so the header never depends on the page. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;

  const ownerScoped = session.role === 'owner';
  if (!session.manage && !ownerScoped) {
    return fail('FORBIDDEN', 'Payouts are visible to finance and management roles.', 403);
  }

  const url = new URL(request.url);
  const state = url.searchParams.get('state');
  const period = url.searchParams.get('period');
  const q = url.searchParams.get('q')?.trim() || null;
  // One owner's payouts, for the owner's page.
  const ownerId = url.searchParams.get('ownerId')?.trim() || null;
  if (state && !STATES.includes(state)) return fail('VALIDATION', 'Unknown payout state.', 422);
  if (period && !/^\d{4}-\d{2}$/.test(period)) return fail('VALIDATION', 'Period must look like 2026-08.', 422);
  const page = Math.max(1, Math.floor(Number(url.searchParams.get('page')) || 1));
  const pageSize = Math.min(500, Math.max(1, Math.floor(Number(url.searchParams.get('pageSize')) || 100)));

  // Everything but the state filter: the state counts are taken over this.
  const base: string[] = [], args: unknown[] = [];
  if (ownerScoped) { base.push('o.user_id = ?'); args.push(session.userId); }
  if (period) { base.push('s.period_start = ?'); args.push(`${period}-01`); }
  if (ownerId) { base.push('y.owner_id = ?'); args.push(ownerId); }
  if (q) { base.push('o.display_name ILIKE ?'); args.push(`%${q.replace(/[%_\\]/g, m => '\\' + m)}%`); }
  const ids = idList(url);
  if (ids.length) { base.push(`y.id IN (${ids.map(() => '?').join(', ')})`); args.push(...ids); }
  const baseSql = base.length ? 'AND ' + base.join(' AND ') : '';
  const FROM = 'FROM payouts y JOIN owners o ON o.id = y.owner_id LEFT JOIN owner_statements s ON s.id = y.statement_id';

  const [rows, counts, periods] = await Promise.all([
    all<any>(env, `
      SELECT y.*, o.display_name, o.bank_name, o.bank_account_last4, substr(s.period_start, 1, 7) AS period
      ${FROM} WHERE 1 = 1 ${baseSql} ${state ? 'AND y.state = ?' : ''}
      ORDER BY CASE y.state WHEN 'failed' THEN 0 WHEN 'pending' THEN 1 WHEN 'processing' THEN 2 WHEN 'paid' THEN 3 ELSE 4 END,
               CASE WHEN y.state = 'paid' THEN y.paid_at END DESC NULLS LAST, y.amount DESC, y.id
      LIMIT ? OFFSET ?`, ...args, ...(state ? [state] : []), pageSize, (page - 1) * pageSize),
    all<any>(env, `SELECT y.state, COUNT(*) AS n, COALESCE(SUM(y.amount), 0) AS amount ${FROM} WHERE 1 = 1 ${baseSql} GROUP BY y.state`, ...args),
    all<any>(env, `SELECT DISTINCT substr(s.period_start, 1, 7) AS period ${FROM} WHERE s.period_start IS NOT NULL ${ownerScoped ? 'AND o.user_id = ?' : ''} ORDER BY 1 DESC`, ...(ownerScoped ? [session.userId] : [])),
  ]);
  const byState = Object.fromEntries(STATES.map(st => [st, { count: 0, amount: 0 }])) as Record<string, { count: number; amount: number }>;
  for (const c of counts) byState[c.state] = { count: Number(c.n), amount: Number(c.amount) };

  return json({
    generatedAt: new Date().toISOString(),
    filtersApplied: { state: state ?? 'all', period: period ?? 'all', q: q ?? '', ownerId: ownerId ?? '' },
    page, pageSize,
    total: state ? byState[state].count : STATES.reduce((n, st) => n + byState[st].count, 0),
    counts: Object.fromEntries(STATES.map(st => [st, byState[st].count])),
    outstanding: byState.failed.amount + byState.pending.amount + byState.processing.amount,
    periods: periods.map(p => p.period),
    data: (rows as any[]).map(r => ({
      id: r.id,
      ref: payoutRef(String(r.id)), statementId: r.statement_id, period: r.period ?? null,
      ownerName: r.display_name, amount: Number(r.amount), currency: r.currency,
      state: r.state, method: METHOD_LABEL[r.method] ?? r.method,
      // Never the full account number, only the tail.
      bankName: r.bank_name, bankLast4: r.bank_account_last4 || r.bank_last4,
      paidAt: r.paid_at, failureReason: r.failure_reason, source: r.source ?? 'generated',
    })),
  });
};

/** Imported ids are "wb-payout-<owner hash>-<yyyymm>": the plain tail would give every owner that month the same
 *  reference, so those read PAY-2608-B24C (month, then the owner). Other ids keep their usual tail. */
function payoutRef(id: string) {
  const m = /^(.*)-(\d{4})(\d{2})$/.exec(id);
  if (!m) return refOf('PAY', id);
  return `PAY-${m[2].slice(2)}${m[3]}-${m[1].replace(/[^A-Za-z0-9]/g, '').slice(-4).toUpperCase()}`;
}

/** POST /api/payouts { statementIds } — creates a payout run from sent statements. */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) {
    return fail('FORBIDDEN', 'You can view payouts but cannot create them. Ask a Finance Admin for access.', 403);
  }

  const { statementIds } = await request.json<{ statementIds: string[] }>();
  if (!statementIds?.length) return fail('VALIDATION', 'Select at least one statement.', 422);

  const placeholders = statementIds.map(() => '?').join(',');
  // No main account is fine when every line's unit has its own (0180); the payout then keeps the first one's last four.
  const extra = (await bankAccountsReady(env)) ? extraLast4Sql('s') : 'NULL::text';
  const rows = await all<any>(env, `
    SELECT s.id, s.state, s.owner_id, s.net_payout, o.bank_account_last4, ${extra} AS extra_last4,
           EXISTS (SELECT 1 FROM payouts x WHERE x.statement_id = s.id AND x.state <> 'cancelled') AS has_payout
    FROM owner_statements s JOIN owners o ON o.id = s.owner_id
    WHERE s.id IN (${placeholders})`, ...statementIds);

  const created: { id: string; statement_id: string; owner_id: string; amount: number; bank_last4: string }[] = [];
  const skipped: { id: string; reason: string }[] = [];

  const paidBy = await statementsPaidBy(env, rows.map(s => String(s.id)));
  for (const s of rows) {
    if (s.state !== 'sent' && s.state !== 'paid') {
      skipped.push({ id: s.id, reason: 'Cannot pay out. The statement has not been sent to the owner.' });
      continue;
    }
    // Sending a statement already creates its payout (statements/send.ts); a second row would pay the owner twice.
    if (s.has_payout) {
      skipped.push({ id: s.id, reason: 'This statement already has a payout.' });
      continue;
    }
    const by = paidBy.get(s.id);
    if (by) {
      skipped.push({ id: s.id, reason: `${by.no} pays this statement already.` });
      continue;
    }
    if (Number(s.net_payout) <= 0) {
      skipped.push({ id: s.id, reason: 'Nothing is owed on this statement.' });
      continue;
    }
    const last4: string | null = s.bank_account_last4 || s.extra_last4;
    if (!last4) {
      skipped.push({ id: s.id, reason: 'No bank details on file for this owner.' });
      continue;
    }
    created.push({ id: crypto.randomUUID(), statement_id: s.id, owner_id: s.owner_id, amount: s.net_payout, bank_last4: last4 });
  }

  if (created.length) {
    await transaction(env, async tx => {
      await run(tx, `
        INSERT INTO payouts (id, statement_id, owner_id, amount, currency, state, method, bank_last4, created_at)
        SELECT x.id, x.statement_id, x.owner_id, x.amount, 'MYR', 'pending', 'bank_transfer', x.bank_last4, ?
        FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, statement_id text, owner_id text, amount integer, bank_last4 text)`,
        nowIso(), JSON.stringify(created));
      await auditMany(tx, created.map(p => ({
        actorId: session.userId, actorLabel: session.fullName, action: 'payout.create',
        entityTable: 'payouts', entityId: p.id, after: { statementId: p.statement_id, amount: p.amount },
      })));
    });
  }

  return json({ created: created.length, skipped });
};

/** PATCH — mark a payout paid or failed. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Finance access is required.', 403);

  const b = await request.json<{ id: string; state: string; failureReason?: string }>().catch(() => null);
  const { id, state, failureReason } = b ?? ({} as { id: string; state: string; failureReason?: string });
  if (!['processing', 'paid', 'failed'].includes(state)) return fail('VALIDATION', 'Unknown payout state.', 422);

  const before = await one<any>(env, 'SELECT state, statement_id FROM payouts WHERE id = ?', id);
  if (!before) return fail('NOT_FOUND', 'That payout no longer exists.', 404);
  if (before.state === 'paid') return fail('CONFLICT', 'That payout is already paid.', 409);
  if (before.state === 'cancelled') return fail('CONFLICT', CANCELLED, 409);
  if (state === 'failed' && !failureReason?.trim()) return fail('VALIDATION', 'Say why it failed.', 422, { failureReason: 'Give the reason the bank gave.' });

  // A payment voucher pays the statement (Paid on the Unit report): the same money is not sent twice.
  const by = state === 'failed' ? null : (await statementsPaidBy(env, [String(before.statement_id)])).get(String(before.statement_id));
  if (by) return fail('CONFLICT', `${by.no} pays this statement already, so its payout is not paid as well. Mark the payout failed, or cancel that voucher first.`, 409);

  // The update checks the state again: a payout cancelled by Unlock final (or paid) between the read and the write is
  // left as it is (review I4).
  const moved = await one<{ id: string }>(env, `UPDATE payouts SET state = ?, paid_at = ?, failure_reason = ?
    WHERE id = ? AND state NOT IN ('paid', 'cancelled') RETURNING id`,
    state, state === 'paid' ? nowIso() : null, state === 'failed' ? (failureReason ?? null) : null, id);
  if (!moved) {
    const now = await one<{ state: string }>(env, 'SELECT state FROM payouts WHERE id = ?', id);
    return fail('CONFLICT', now?.state === 'cancelled' ? CANCELLED : 'That payout is already paid.', 409);
  }

  if (state === 'paid') {
    await run(env, "UPDATE owner_statements SET state = 'paid' WHERE id = ? AND state IN ('sent', 'finalised')", before.statement_id);    /* The statement's payout is the owner's money for the repairs billed that month, so those jobs read as collected
       (owner, 24 Nov 2026). Only owner-paid jobs not yet marked, billed inside the statement's period, on this owner's
       units. A failure here never undoes the payout: the job can still be ticked by hand. */
    try {
      const today = mytToday();
      const ticked = await all<{ id: string }>(env, `UPDATE maintenance_issues m SET collected_at = ?
          FROM owner_statements s JOIN units u ON u.owner_id = s.owner_id
         WHERE s.id = ? AND m.unit_id = u.id AND m.charge_to = 'owner' AND (m.collected_at IS NULL OR m.collected_at = '')
           AND m.billing_date >= s.period_start::text AND m.billing_date <= s.period_end::text
        RETURNING m.id`, today, before.statement_id);
      if (ticked.length) await auditMany(env, ticked.map(t => ({ actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.collected_with_payout',
        entityTable: 'maintenance_issues', entityId: t.id, after: { collectedAt: today, payoutId: id } })));
    } catch (e) {
      await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'maintenance.collected_with_payout_failed', entityTable: 'payouts', entityId: id, after: { error: e instanceof Error ? e.message : String(e) } });
    }
  }

  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'payout.' + state,
    entityTable: 'payouts', entityId: id,
    before: { state: before.state }, after: { state, failureReason: failureReason ?? null },
  });
  const owner = await one<{ display_name: string; email: string; amount: number; bank_account_last4: string }>(env, `
    SELECT o.display_name, o.email, y.amount, o.bank_account_last4
    FROM payouts y JOIN owners o ON o.id = y.owner_id WHERE y.id = ?`, id);

  if (state === 'failed') {
    await notifyUsers(env, 'finance', {
      kind: 'payout.failed', title: `Payout to ${owner?.display_name ?? 'an owner'} failed`,
      body: failureReason ?? null, link: '/owners?view=payouts', entityTable: 'payouts', entityId: id, except: session.userId,
    });
  }
  if (owner && (state === 'paid' || state === 'failed')) {
    const amount = `${rmText(owner.amount)}`;
    await notify(env, {
      template: state === 'paid' ? 'owner.payout_paid' : 'owner.payout_failed',
      recipient: owner.email,
      channel: 'email',
      subject: state === 'paid' ? 'Your payout has been sent' : 'We could not complete your payout',
      body: state === 'paid'
        ? `${amount} was transferred to your account ending ${owner.bank_account_last4}.`
        : `We could not complete your ${amount} payout. ${failureReason ?? 'We will contact you shortly.'}`,
      entityTable: 'payouts', entityId: id,
      // A failed payout overrides quiet hours — the owner is expecting money.
      urgent: state === 'failed',
    });
  }

  return json({ ok: true });
};
