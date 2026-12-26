import { type Env, one, run, json, fail, audit, nowIso, transaction } from '../../../../_lib/db';
import { rmText } from '../../../../_lib/format';
import { requireSession, type Session } from '../../../../_lib/auth';
import { mayChangeAdjustments } from '../../../../_lib/ownerScope';
import { approvalsEnabled, submit } from '../../../../_lib/approvals';
import { o2LockProblem, releaseProblem, releaseMonthsProblem } from '../../../../_lib/lockGuards';
import { monthLabel } from '../../../../_lib/stageLocks';
import { monthlyParts, MAX_MONTHLY_PARTS } from '../../../../../src/lib/monthlyRelease';
import { isCarryRef } from '../../../../../src/lib/carryOver';

const LOCKED = ['finalised', 'sent', 'paid'];

/** PATCH /api/owners/:id/adjustments/:adjId { action, month?, note? } — one person's deliberate change of state.
 *  Nothing here runs on its own: a held debt stays held until someone releases it.
 *    release  held -> open. `month` (YYYY-MM, optional) dates it to that month's first day, so the statement
 *             generated for that month deducts it; without it the original date stands (the first month
 *             ending after it). A month whose statement for this owner is already final is refused.
 *             With `monthly` (sen) a held debt is deducted that much a month from `month` on instead (releaseMonthly),
 *             each part named `description` (optional, the debt's own description otherwise) with "(1 of n)".
 *    hold     open -> held. Not once a final statement carries it.
 *    settle   open or held -> settled, paid outside Property OS; `note` says where. Not once a final statement carries it.
 *             A held one (a debt written off) is settled at once, or staged for approval (202) when approvals are on.
 *  When a provisional statement carried the adjustment, holding or settling takes it off that statement's list:
 *  regenerate the month to rebuild the statement's lines. */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayChangeAdjustments(session)) return fail('FORBIDDEN', 'Only management, finance and operations managers can change owner adjustments.', 403);
  const ownerId = String(params.id), id = String(params.adjId);

  const cur = await one<Current>(env, `
    SELECT a.kind, a.amount, a.description, a.state, a.occurred_on, a.reference, a.unit_id, a.statement_id, s.state AS statement_state, s.period_start
    FROM owner_adjustments a LEFT JOIN owner_statements s ON s.id = a.statement_id WHERE a.id = ? AND a.owner_id = ?`, id, ownerId);
  if (!cur) return fail('NOT_FOUND', 'That adjustment no longer exists.', 404);

  const b = await request.json<any>().catch(() => null);
  const action = b?.action;
  const now = nowIso();
  const onFinal = !!cur.statement_id && LOCKED.includes(cur.statement_state ?? '');
  const regenerate = cur.statement_id && !onFinal ? String(cur.period_start).slice(0, 7) : null;

  if (action === 'release') {
    if (cur.state !== 'held') return fail('WRONG_STATE', 'Only a held adjustment can be released.', 409);
    if (b?.monthly !== undefined && b.monthly !== null) return releaseMonthly(env, session, ownerId, id, cur, b);
    let occurredOn = cur.occurred_on;
    if (b?.month !== undefined && b.month !== null && b.month !== '') {
      const month = String(b.month);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail('VALIDATION', 'Pick the statement month.', 422, { month: 'Pick the statement month.' });
      const locked = await one(env, `SELECT 1 AS x FROM owner_statements WHERE owner_id = ? AND period_start = ? AND state IN ('finalised','sent','paid')`, ownerId, `${month}-01`);
      if (locked) return fail('PERIOD_LOCKED', 'That month\'s statement for this owner is already final. Pick a later month.', 409, { month: 'Already final.' });
      occurredOn = `${month}-01`;
    }
    // Not into a month whose O2 is locked for the unit it counts on (owner statement close).
    const locked = await releaseProblem(env, { owner_id: ownerId, unit_id: cur.unit_id }, String(occurredOn).slice(0, 7));
    if (locked) return fail('PERIOD_LOCKED', locked, 409, { month: 'This month\'s O2 is locked.' });
    const done = await one(env, `UPDATE owner_adjustments SET state = 'open', occurred_on = ?, statement_id = NULL, updated_at = ? WHERE id = ? AND state = 'held' RETURNING id`, occurredOn, now, id);
    if (!done) return fail('WRONG_STATE', 'Someone else changed this adjustment. Reload and try again.', 409);
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'owner_adjustment.release', entityTable: 'owner_adjustments', entityId: id,
      before: { state: 'held', occurredOn: cur.occurred_on }, after: { state: 'open', occurredOn } });
    return json({ ok: true, state: 'open', occurredOn });
  }

  if (action === 'hold' || action === 'settle') {
    const allowed = action === 'hold' ? ['open'] : ['open', 'held'];
    if (!allowed.includes(cur.state)) return fail('WRONG_STATE', action === 'hold' ? 'Only an open adjustment can be held.' : 'This adjustment is already settled.', 409);
    if (onFinal) return fail('ON_FINAL_STATEMENT', `The ${String(cur.period_start).slice(0, 7)} statement already carries this adjustment and is final.`, 409);
    const locked = await o2LockProblem(env, { id, owner_id: ownerId, unit_id: cur.unit_id, occurred_on: cur.occurred_on, state: cur.state }, action);
    if (locked) return fail('PERIOD_LOCKED', locked, 409);
    const note = String(b?.note ?? '').trim();
    if (action === 'settle' && (!note || note.length > 300)) return fail('VALIDATION', 'Say where it was settled, in up to 300 characters.', 422, { note: 'Say where it was settled.' });
    if (action === 'settle' && cur.state === 'held') {
      // Writing off a held debt forgoes money owed to the company; with approvals on a second person approves it
      // (functions/_lib/approvals.ts). Either way the approval executor settles it.
      const row = await one<{ amount: number; description: string; display_name: string }>(env,
        'SELECT a.amount, a.description, o.display_name FROM owner_adjustments a JOIN owners o ON o.id = a.owner_id WHERE a.id = ?', id);
      if (await approvalsEnabled(env) && await one(env, `SELECT 1 AS x FROM approval_requests WHERE kind = 'debt_write_off' AND status = 'pending' AND payload->>'adjustmentId' = ?`, id)) {
        return fail('ALREADY_REQUESTED', 'A write-off of this debt is already waiting for approval.', 409);
      }
      const amount = Math.abs(Number(row?.amount ?? 0));
      return submit(env, session, {
        kind: 'debt_write_off', entity: 'owners', entityId: ownerId, amount, reason: note,
        summary: `Write off ${rmText(amount)} held for ${row?.display_name ?? 'owner'}: ${row?.description ?? ''}`.trim(),
        payload: { ownerId, adjustmentId: id, note },
      }, () => json({ ok: true, state: 'settled', regenerate }));
    }
    const to = action === 'hold' ? 'held' : 'settled';
    const done = await one(env, `UPDATE owner_adjustments SET state = ?, statement_id = NULL, settled_note = ?, updated_at = ? WHERE id = ? AND state = ? RETURNING id`,
      to, action === 'settle' ? note : null, now, id, cur.state);
    if (!done) return fail('WRONG_STATE', 'Someone else changed this adjustment. Reload and try again.', 409);
    // The note can name people or accounts, so the audit records only that one was given.
    await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: `owner_adjustment.${action}`, entityTable: 'owner_adjustments', entityId: id,
      before: { state: cur.state, statementId: cur.statement_id }, after: { state: to, ...(action === 'settle' ? { noted: true } : {}) } });
    return json({ ok: true, state: to, regenerate });
  }

  return fail('VALIDATION', 'Unknown action. Use release, hold or settle.', 422);
};

interface Current {
  kind: string; amount: number; description: string; state: string; occurred_on: string; reference: string | null; unit_id: string | null;
  statement_id: string | null; statement_state: string | null; period_start: string | null;
}

/** release with `monthly`: a held debt deducted that much a month (chew, 4 Dec 2026: Skyline C-10-13's renovation
 *  balance of RM 7,000 at RM 1,000 a month after GRR). One open charge to the owner per month from `month`, as the
 *  workbook's monthly "RENOVATION BALANCE DEDUCTION", dated the month's first day so that month's statement deducts it,
 *  "<description> (i of n)", the last one what is left (src/lib/monthlyRelease.ts). The held debt is settled, its note
 *  saying where it went. Every month must still be open for the debt: not final for the owner, its O2 not locked.
 *  Nothing is forgiven, so no approval is asked. A balance carried from an earlier month (src/lib/carryOver.ts) is known by
 *  its reference, to that month's next Make final and to the books, so the charges take it over from the settled debt. */
async function releaseMonthly(env: Env, session: Session, ownerId: string, id: string, cur: Current, b: any): Promise<Response> {
  const total = -Number(cur.amount);
  if (!(total > 0)) return fail('VALIDATION', 'Only a debt, an amount the owner owes, can be deducted each month.', 422, { monthly: 'Only for a debt.' });
  const month = String(b?.month ?? '');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail('VALIDATION', 'Pick the first month.', 422, { month: 'Pick the first month.' });
  const monthly = b.monthly;
  if (!Number.isInteger(monthly) || monthly <= 0 || monthly >= total) {
    return fail('VALIDATION', `Enter the amount a month, above RM 0.00 and below ${rmText(total)}.`, 422, { monthly: 'Enter the amount a month.' });
  }
  const parts = monthlyParts(total, monthly, month);
  if (!parts) return fail('VALIDATION', `That is more than ${MAX_MONTHLY_PARTS} months. Enter a larger amount a month.`, 422, { monthly: `At most ${MAX_MONTHLY_PARTS} months.` });
  const description = typeof b?.description === 'string' && b.description.trim() ? b.description.trim() : cur.description;
  if (description.length > 200) return fail('VALIDATION', 'Keep the description to 200 characters.', 422, { description: 'Up to 200 characters.' });
  if (await one(env, `SELECT 1 AS x FROM approval_requests WHERE kind = 'debt_write_off' AND status = 'pending' AND payload->>'adjustmentId' = ?`, id)) {
    return fail('ALREADY_REQUESTED', 'A write-off of this debt is waiting for approval. Reject it first.', 409);
  }
  const closed = await releaseMonthsProblem(env, { owner_id: ownerId, unit_id: cur.unit_id }, parts.map(p => p.month));
  if (closed) return fail('PERIOD_LOCKED', closed, 409, { month: 'A month is closed.' });

  const n = parts.length, last = parts[n - 1];
  const settledNote = `Deducted monthly, ${monthLabel(month)} to ${monthLabel(last.month)}: ${n} charges of ${rmText(monthly)}`
    + `${last.amount !== monthly ? `, the last ${rmText(last.amount)}` : ''}.`;
  const rows = parts.map((p, i) => ({ id: `adj-monthly-${crypto.randomUUID()}`, amount: -p.amount, description: `${description} (${i + 1} of ${n})`, occurredOn: `${p.month}-01` }));
  const at = nowIso(), carried = isCarryRef(cur.reference) ? cur.reference : null;
  const made = await transaction(env, async tx => {
    const settled = await one(tx, `UPDATE owner_adjustments SET state = 'settled', statement_id = NULL, settled_note = ?, reference = ?, updated_at = ? WHERE id = ? AND owner_id = ? AND state = 'held' RETURNING id`,
      settledNote, carried ? null : cur.reference, at, id, ownerId);
    if (!settled) return false;
    await run(tx, `
      INSERT INTO owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_by, created_at, updated_at)
      SELECT x->>'id', ?, ?, 'charge', (x->>'amount')::int, x->>'description', x->>'occurredOn', ?, 'open', 'manual', ?, ?, ?
      FROM jsonb_array_elements(?::text::jsonb) x`, ownerId, cur.unit_id, carried, session.userId, at, at, JSON.stringify(rows));
    // Each part's history starts here (what audit() writes, one row per part in one statement).
    await run(tx, `
      INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at)
      SELECT ?, ?, 'owner_adjustment.create', 'owner_adjustments', x->>'id', NULL, x::text, 'web', ?
      FROM jsonb_array_elements(?::text::jsonb) x`, session.userId, session.fullName, at,
      JSON.stringify(rows.map(r => ({ id: r.id, ownerId, unitId: cur.unit_id, kind: 'charge', amount: r.amount, description: r.description, occurredOn: r.occurredOn, state: 'open', releasedFrom: id }))));
    await audit(tx, { actorId: session.userId, actorLabel: session.fullName, action: 'owner_adjustment.release_monthly', entityTable: 'owner_adjustments', entityId: id,
      before: { state: 'held', amount: Number(cur.amount) }, after: { state: 'settled', monthly, from: month, to: last.month, parts: rows.map(r => r.id) } });
    return true;
  });
  if (!made) return fail('WRONG_STATE', 'Someone else changed this adjustment. Reload and try again.', 409);
  return json({ ok: true, state: 'settled', parts: rows.map(r => ({ id: r.id, amount: r.amount, occurredOn: r.occurredOn, description: r.description })) });
}

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!mayChangeAdjustments(session)) return fail('FORBIDDEN', 'Only management, finance and operations managers can remove owner adjustments.', 403);
  const ownerId = String(params.id), id = String(params.adjId);

  const cur = await one<{ kind: string; amount: number; description: string; occurred_on: string; reference: string | null; state: string; unit_id: string | null; statement_id: string | null; statement_state: string | null; period_start: string | null }>(env, `
    SELECT a.kind, a.amount, a.description, a.occurred_on, a.reference, a.state, a.unit_id, a.statement_id, s.state AS statement_state, s.period_start
    FROM owner_adjustments a LEFT JOIN owner_statements s ON s.id = a.statement_id WHERE a.id = ? AND a.owner_id = ?`, id, ownerId);
  if (!cur) return fail('NOT_FOUND', 'That adjustment no longer exists.', 404);
  if (cur.statement_id && LOCKED.includes(cur.statement_state ?? '')) {
    return fail('ON_FINAL_STATEMENT', `The ${String(cur.period_start).slice(0, 7)} statement already carries this adjustment and is final.`, 409);
  }
  if (isCarryRef(cur.reference)) return fail('CARRIED', 'This is what an earlier month could not deduct, so it cannot be removed. Hold it, or mark it settled outside.', 409);
  if (await one(env, `SELECT 1 AS x FROM approval_requests WHERE kind = 'debt_write_off' AND status = 'pending' AND payload->>'adjustmentId' = ?`, id)) {
    return fail('ALREADY_REQUESTED', 'A write-off of this debt is waiting for approval. Reject it first.', 409);
  }
  const locked = await o2LockProblem(env, { id, owner_id: ownerId, unit_id: cur.unit_id, occurred_on: cur.occurred_on, state: cur.state }, 'delete');
  if (locked) return fail('PERIOD_LOCKED', locked, 409);

  await run(env, 'DELETE FROM owner_adjustments WHERE id = ? AND owner_id = ?', id, ownerId);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'owner_adjustment.delete', entityTable: 'owner_adjustments', entityId: id,
    before: { ownerId, kind: cur.kind, amount: cur.amount, description: cur.description, occurredOn: cur.occurred_on, state: cur.state, statementId: cur.statement_id }, after: null });
  return json({ ok: true, regenerate: cur.statement_id ? String(cur.period_start).slice(0, 7) : null });
};
