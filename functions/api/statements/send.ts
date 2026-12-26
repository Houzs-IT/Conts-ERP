import { type Env, all, run, json, fail, nowIso } from '../../_lib/db';
import { rmText } from '../../_lib/format';
import { requireSession } from '../../_lib/auth';
import { notify } from '../../_lib/notify';
import { auditMany } from '../../_lib/history';
import { bankAccountsReady, extraLast4Sql } from '../../_lib/ownerBank';
import { statementsPaidBy } from '../../_lib/ownersOwed';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) {
    return fail('FORBIDDEN', 'You can view statements but cannot send them. Ask a Finance Admin for access.', 403);
  }

  const { statementIds } = await request.json<{ statementIds: string[] }>();
  if (!statementIds?.length) return fail('VALIDATION', 'Select at least one statement.', 422);

  const placeholders = statementIds.map(() => '?').join(',');
  const rows = await all<{ id: string; state: string; owner_id: string }>(env,
    `SELECT id, state, owner_id FROM owner_statements WHERE id IN (${placeholders})`, ...statementIds);

  // Only finalised statements may be sent — provisional figures must never reach owners. The update itself checks the
  // state again: a statement unlocked (Unlock final) between the read and the write stays a draft (review I4).
  const asked = rows.filter(r => r.state === 'finalised');
  const changed = asked.length ? new Set((await all<{ id: string }>(env, `UPDATE owner_statements SET state = 'sent', sent_at = ?
    WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND state = 'finalised' RETURNING id`, new Date().toISOString(), JSON.stringify(asked.map(r => r.id)))).map(r => r.id)) : new Set<string>();
  const notFinal = rows.filter(r => !changed.has(r.id));
  const sendable = rows.filter(r => changed.has(r.id));
  // Marked sent, but the email has not gone out: named, so nobody believes the owner has it (drill, 25 Dec 2026).
  const notEmailed: { id: string; reason: string }[] = [];

  if (sendable.length) {
    // The database side in a handful of writes for the whole selection (a month is about 100 owners); it was
    // eleven queries per statement, one after another, before the first email went out.
    const ids = JSON.stringify(sendable.map(r => r.id));
    await auditMany(env, sendable.map(r => ({
      actorId: session.userId, actorLabel: session.fullName, action: 'statement.send',
      entityTable: 'owner_statements', entityId: r.id, before: { state: 'finalised' }, after: { state: 'sent' },
    })));
    // No main account is fine when every line's unit has its own (0180); the payout then keeps the first one's last four.
    const extra = (await bankAccountsReady(env)) ? extraLast4Sql('s') : 'NULL::text';
    const info = await all<{ id: string; net_payout: number; owner_id: string; bank_account_last4: string | null; extra_last4: string | null; display_name: string; email: string; has_payout: boolean }>(env, `
      SELECT s.id, s.net_payout, s.owner_id, o.bank_account_last4, ${extra} AS extra_last4, o.display_name, o.email,
             EXISTS (SELECT 1 FROM payouts p WHERE p.statement_id = s.id AND p.state <> 'cancelled') AS has_payout
      FROM owner_statements s JOIN owners o ON o.id = s.owner_id
      WHERE s.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, ids);
    const byId = new Map(info.map(x => [x.id, x]));
    // A sent statement gets its payout row straight away. With no bank details on file it starts as failed, so finance sees it.
    // None for one a payment voucher pays (Paid on the Unit report): its money has gone; nor for one with nothing to pay,
    // where what the units were short is deducted later (src/lib/carryOver.ts).
    const paidBy = await statementsPaidBy(env, sendable.map(r => r.id));
    const payouts = sendable.map(r => byId.get(r.id)).filter((p): p is NonNullable<typeof p> => !!p && !p.has_payout && !paidBy.has(p.id) && Number(p.net_payout) > 0).map(p => {
      const last4 = p.bank_account_last4 || p.extra_last4;
      return {
        id: crypto.randomUUID(), statement_id: p.id, owner_id: p.owner_id, amount: p.net_payout, state: last4 ? 'pending' : 'failed',
        bank_last4: last4, failure_reason: last4 ? null : 'No bank details on file for this owner.',
      };
    });
    if (payouts.length) {
      await run(env, `
        INSERT INTO payouts (id, statement_id, owner_id, amount, currency, state, method, bank_last4, failure_reason, created_at)
        SELECT x.id, x.statement_id, x.owner_id, x.amount, 'MYR', x.state, 'bank_transfer', x.bank_last4, x.failure_reason, ?
        FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, statement_id text, owner_id text, amount int, state text, bank_last4 text, failure_reason text)`,
        nowIso(), JSON.stringify(payouts));
      await auditMany(env, payouts.map(p => ({ actorId: session.userId, actorLabel: session.fullName, action: 'payout.create', entityTable: 'payouts', entityId: p.id, after: { statementId: p.statement_id, amount: p.amount } })));
    }
    for (const r of sendable) {
      const owner = byId.get(r.id);
      if (!owner) continue;
      const mail = await notify(env, {
        template: 'owner.statement_ready',
        recipient: owner.email,
        channel: 'email',
        subject: 'Your statement is ready',
        body: `Your statement is ready. Net payout ${rmText(owner.net_payout)}. Sign in to the owner portal to see every line.`,
        entityTable: 'owner_statements', entityId: r.id,
      });
      if (mail.state !== 'sent') notEmailed.push({ id: r.id, reason: mail.reason ?? (mail.state === 'queued' ? 'Waiting to be sent.' : 'The email could not be sent.') });
    }
  }

  // Partial failure returns what succeeded and names only what did not.
  return json({
    sent: sendable.length,
    failed: notFinal.map(r => ({ id: r.id, reason: 'Not sent. This statement is still a draft. Mark it final first.' })),
    notEmailed,
  });
};
