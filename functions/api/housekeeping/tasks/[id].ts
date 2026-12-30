import { maySeeCleanerPay } from '../../../_lib/cleaningPowers';
import { type Env, all, one, run, json, fail, audit, nowIso, transaction } from '../../../_lib/db';
import { parkingFor } from '../../../_lib/unitPurpose';
import { isOnTask, currentCleaners } from '../../../_lib/taskCleaners';
import { unitLayoutSql, unitMattressesSql, unitLayout } from '../../../_lib/unitLayout';
import { requireSession, isFieldRole } from '../../../_lib/auth';
import { cleanPrice, priceForKind, kindPriceColumns, writeKindCharge, hasTaskPayer, type KindPrice } from '../../../_lib/cleaning';
import { costNotice, editNotices } from '../../../_lib/lockGuards';
import { costStageOf, monthLabel } from '../../../_lib/stageLocks';
import { isExpenseLocked } from '../../../_lib/expenses';
import { CLEAN_PAYER_LABEL, isCleanPayer, OWNER_STAY, OWN_STAY_PAYER, payerFor } from '../../../../src/lib/cleanPayer';
import { STAY_CHANNEL_SQL } from '../../../_lib/ownStay';
import { hasCleanPrices, cleanBook } from '../../../_lib/cleaningPrices';
import { mayEditCredentials, usedBySql } from '../../../_lib/credentials';
import { cleanStage } from '../../../_lib/media';
import { reviseInvoice } from '../../../_lib/cleaningBilling';

/** The types the office picks between on the board and in History. */
const PICKABLE = ['turnover', 'deep_clean'] as const;

/** GET /api/housekeeping/tasks/:id — what the clean's detail panel needs in one answer: the proof
 *  photos and videos, the unit's access (the code in the clear for the cleaner on the job; masked for the office, whose
 *  reveal is a separate audited call), what the clean costs the unit and whether it has been charged, and the damage reported from it. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  const id = String(params.id);
  const layoutSql = await unitLayoutSql(env);
  const mattressSql = await unitMattressesSql(env);
  const priced = await hasCleanPrices(env);
  const payerReady = await hasTaskPayer(env);
  const t = await one<any>(env, `
    SELECT ${priced ? 't.amount, t.cleaner_pay, t.external_address, t.external_client, t.external_phone,' : ''}${payerReady ? ' t.charge_to,' : ''} t.id, t.kind, t.state, t.unit_id, t.assignee_id, u.bedrooms, u.bathrooms, ${layoutSql} AS layout_type, ${mattressSql} AS mattresses, t.instructions, t.started_at, t.completed_at, t.guest_left_at,
           t.created_at, t.scheduled_for, t.due_at, t.title, t.reservation_id, ${STAY_CHANNEL_SQL('t')} AS stay_channel, cb.full_name AS completed_by_name,
           COALESCE(t.scheduled_for, t.due_at, t.created_at) AS day_at, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name
    FROM tasks t LEFT JOIN units u ON u.id = t.unit_id LEFT JOIN properties p ON p.id = u.property_id
    LEFT JOIN users cb ON cb.id = t.completed_by WHERE t.id = ?`, id);
  if (!t) return fail('NOT_FOUND', 'That cleaning job no longer exists. Refresh the list.', 404);
  const field = isFieldRole(session.role);
  if (field && !(await isOnTask(env, t.id, session.userId))) return fail('FORBIDDEN', 'That job is assigned to someone else.', 403);

  const media = await all<any>(env, `
    SELECT d.id, d.kind, d.file_name, d.mime_type, d.byte_size, d.created_at, u.full_name AS uploader
    FROM documents d LEFT JOIN users u ON u.id = d.uploaded_by
    WHERE d.task_id = ? AND d.kind IN ('photo','video') ORDER BY d.created_at`, id);
  const creds = await all<any>(env, `SELECT id, kind, label, instruction, secret FROM access_credentials c WHERE unit_id = ?${await usedBySql(env, 'c', 'cleaner')} ORDER BY label`, t.unit_id);
  const charged = await one<{ id: string; amount: number; charge_to: string; unit_id: string; deduct_month: string }>(env,
    `SELECT id, amount, charge_to, unit_id, deduct_month FROM expenses WHERE task_id = ? ORDER BY created_at LIMIT 1`, id);
  // Who pays (Paid by, migration 0455): the charge's payer once charged, else the job's own choice. Office only; a clean
  // already charged changes with Full Operations access, and not once its owner statement is final. After the owner's own
  // stay it is no choice: a record on the unit (an earlier one already on a statement may still be made that).
  const ownStay = t.stay_channel === OWNER_STAY;
  const payer = field || !t.unit_id ? null : {
    chargeTo: charged ? String(charged.charge_to) : payerFor(t.charge_to, t.stay_channel),
    chargeId: charged?.id ?? null,
    ready: payerReady,
    ownStay,
    mayChange: payerReady && (!charged || !!session.manage),
    fixed: ownStay && charged?.charge_to !== 'owner' ? OWN_STAY_PAYER
      : !charged ? null
      : !isCleanPayer(charged.charge_to) ? 'Paid by another payer: change it on the unit\'s costs.'
      : (await isExpenseLocked(env, charged)) ? `The owner statement for ${monthLabel(charged.deduct_month)} is final, so who pays cannot change.` : null,
  };
  // The job's own amount, else the price table's, else (price not set) the old pricing. An external job has only its own.
  const clean = t.unit_id && priced ? await cleanBook(env, t.unit_id) : null;
  const table = clean ? clean(t.kind, t.day_at) : null;
  const own = t.amount ?? table?.external ?? null;
  const price = own != null ? { amount: Number(own), source: t.amount != null ? 'job' : table?.source ?? 'table' }
    : t.unit_id ? await cleanPrice(env, t.unit_id, t.kind) : { amount: 0, source: 'job' };
  // What the clean is charged and paid as each type the office picks between, on its own day (as priceForKind prices a
  // type change), so a change of type shows its figures before it is saved. Office only.
  const asKind = clean && !field ? Object.fromEntries(await Promise.all(PICKABLE.map(async k => {
    const a = clean(k, t.day_at);
    return [k, { amount: a.external ?? (await cleanPrice(env, t.unit_id, k)).amount, cleanerPay: maySeeCleanerPay(session) ? a.internal : null }] as const;
  }))) : null;
  const damage = await all<any>(env, `SELECT id, title, state, reported_at FROM maintenance_issues WHERE source_task_id = ? ORDER BY reported_at`, id);
  const mask = (s: string | null) => (s ? '•'.repeat(Math.max(2, s.length - 2)) + s.slice(-2) : '');

  return json({
    id, kind: t.kind, state: t.state, unitId: t.unit_id, unitNumber: t.unit_number ?? t.external_address, propertyName: t.property_name ?? 'External',
    instructions: t.instructions ?? null, startedAt: t.started_at ?? null, completedAt: t.completed_at ?? null, guestLeftAt: t.guest_left_at ?? null,
    title: t.title ?? null, scheduledFor: t.scheduled_for ?? null, dueAt: t.due_at ?? null,
    completedBy: t.completed_by_name ?? null, createdAt: t.created_at ?? null, reservationId: t.reservation_id ?? null,
    media: media.map(m => ({ id: m.id, kind: m.kind, url: `/api/documents/${m.id}/download`, fileName: m.file_name, mimeType: m.mime_type, byteSize: Number(m.byte_size), uploadedAt: m.created_at, uploader: m.uploader ?? null, stage: cleanStage(m.file_name) })),
    // The cleaner on the job gets the code itself (only items marked for Cleaner); the office sees it masked and reveals it through the audited route.
    access: creds.map(c => ({ id: c.id, kind: c.kind, label: c.label, instruction: c.instruction, masked: field ? '' : mask(c.secret), hasCode: !!c.secret, code: field ? c.secret || null : null })),
    mayReveal: mayEditCredentials(session),
    // The unit's car park bays (staff sheet UNIT, 17 Oct 2026), with the access details.
    parking: await parkingFor(env, t.unit_id),
    // Amounts are for the office only.
    cost: field ? null : { amount: charged ? Number(charged.amount) : price.amount, source: price.source, charged: !!charged,
      cleanerPay: maySeeCleanerPay(session) ? t.cleaner_pay ?? table?.internal ?? null : null, priceSet: own != null, asKind, payer },
    external: t.unit_id ? null : { address: t.external_address, clientName: t.external_client ?? null, clientPhone: field ? null : t.external_phone ?? null },
    damage: damage.map(d => ({ id: d.id, title: d.title, state: d.state, reportedAt: d.reported_at })),
    cleaners: await currentCleaners(env, id),
    unit: unitLayout(t),
    // The Malaysian day the clean is on, so a link to it (a notification) can open the right day of the board.
    day: t.day_at ? new Date(Date.parse(t.day_at) + 8 * 3600e3).toISOString().slice(0, 10) : null,
  });
};

const CLEAN_KINDS = ['turnover', 'deep_clean', 'light_clean'];

/** PATCH /api/housekeeping/tasks/:id — reschedule OR edit the task's own details.
 *  Reschedule: { scheduledFor, dueAt } (HH:MM, Malaysia, on the task's own day).
 *  Edit:       { title, instructions, kind, amount } — any subset (amount in sen, the office's own figure for this clean,
 *              until it is charged); blanks the instructions
 *              when an empty string is sent. The two shapes may be combined. A new kind re-prices the clean as that
 *              type (cleaning.ts priceForKind): a charged clean's charge to the unit and the cleaner's pay change with it,
 *              refused when its owner statement is final. The answer says what the charge became and any locked month's
 *              notice.
 *  History:    { day: YYYY-MM-DD, completedAt: ISO } corrects a job after the fact; day keeps each time's clock time,
 *              completedAt is for finished jobs only and decides the month the clean counts in Pay.
 *  Paid by:    { chargeTo: 'owner' | 'the_conts' } who pays for the clean (migration 0455; chew, 8 Dec 2026). Before the
 *              clean is charged it is the job's own choice, which chargeClean charges to. A clean already charged
 *              changes its charge too, as PATCH /api/expenses/:id changes who pays a cost: Full Operations access only,
 *              refused once its owner statement is final; a month whose Cleaning is locked keeps its figure and the
 *              difference goes to the next open month (the notice says so). The Conts' charge stays on the unit's costs
 *              as the record and never reaches the owner statement. Not for an external job (its client pays), nor to
 *              'owner' after the owner's own stay (payerFor). */
export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (isFieldRole(session.role)) return fail('FORBIDDEN', 'Cleaners and technicians cannot change cleaning jobs.', 403);

  const id = String(params.id);
  const b = await request.json<any>().catch(() => null);
  const ok = (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

  const t = await one<{ day: string; scheduled_for: string | null; due_at: string | null; created_at: string; completed_at: string | null; state: string; title: string; instructions: string | null; kind: string; unit_id: string | null }>(env, `
    SELECT to_char((COALESCE(scheduled_for, due_at, created_at))::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') AS day, scheduled_for, due_at, created_at, completed_at, state, title, instructions, kind, unit_id
    FROM tasks WHERE id = ?`, id);
  if (!t) return fail('NOT_FOUND', 'That cleaning job no longer exists. Refresh the list.', 404);

  let reprice: { invoiceId: string; sen: number } | null = null;
  // Collect the column changes so a reschedule and an edit can land in one write.
  const sets: string[] = [];
  const args: unknown[] = [];
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};

  const wantsDay = b?.day != null && b.day !== t.day;
  if (b?.day != null && !(typeof b.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.day) && !Number.isNaN(Date.parse(b.day)))) {
    return fail('VALIDATION', 'Pick a day.', 422, { day: 'Pick a day.' });
  }
  const day: string = wantsDay ? b.day : t.day;
  const wantsReschedule = b?.scheduledFor != null || b?.dueAt != null;
  if (wantsReschedule) {
    if (t.state === 'resolved') return fail('CONFLICT', 'A finished cleaning job cannot be moved.', 409);
    if (!ok(b?.scheduledFor) || !ok(b?.dueAt)) return fail('VALIDATION', 'Enter times as HH:MM.', 422);
    if (b.dueAt <= b.scheduledFor) return fail('VALIDATION', 'The end must be after the start.', 422, { dueAt: 'Pick a later end time.' });
    const at = (hm: string) => `${day}T${hm}:00+08:00`;
    sets.push('scheduled_for = ?', 'due_at = ?');
    args.push(at(b.scheduledFor), at(b.dueAt));
    before.scheduledFor = t.scheduled_for; before.dueAt = t.due_at;
    after.scheduledFor = at(b.scheduledFor); after.dueAt = at(b.dueAt);
  } else if (wantsDay) {
    // Same clock time on the new Malaysian day; a job with no times keeps the time it was created at.
    const onDay = (v: string) => `${day}T${new Date(Date.parse(v) + 8 * 3600e3).toISOString().slice(11, 19)}+08:00`;
    const scheduledFor = t.scheduled_for ? onDay(t.scheduled_for) : t.due_at ? null : onDay(t.created_at);
    const dueAt = t.due_at ? onDay(t.due_at) : null;
    sets.push('scheduled_for = ?', 'due_at = ?');
    args.push(scheduledFor, dueAt);
    before.scheduledFor = t.scheduled_for; before.dueAt = t.due_at;
    after.scheduledFor = scheduledFor; after.dueAt = dueAt;
  }

  if (b?.completedAt != null) {
    if (t.state !== 'resolved') return fail('CONFLICT', 'Only a finished cleaning job has a finish time. Mark it done first.', 409);
    const at = typeof b.completedAt === 'string' ? Date.parse(b.completedAt) : NaN;
    if (Number.isNaN(at)) return fail('VALIDATION', 'Pick when it was finished.', 422, { completedAt: 'Pick a day and time.' });
    if (at > Date.now() + 5 * 60e3) return fail('VALIDATION', 'The finish time cannot be in the future.', 422, { completedAt: 'Pick a time that has passed.' });
    const completedAt = new Date(at).toISOString();
    sets.push('completed_at = ?'); args.push(completedAt);
    before.completedAt = t.completed_at; after.completedAt = completedAt;
  }

  if (typeof b?.title === 'string') {
    const title = b.title.trim();
    if (!title) return fail('VALIDATION', 'The title cannot be empty.', 422, { title: 'Give the cleaning job a title.' });
    sets.push('title = ?'); args.push(title.slice(0, 120));
    before.title = t.title; after.title = title.slice(0, 120);
  }
  if (typeof b?.instructions === 'string') {
    const instructions = b.instructions.trim() ? b.instructions.trim().slice(0, 1000) : null;
    sets.push('instructions = ?'); args.push(instructions);
    before.instructions = t.instructions; after.instructions = instructions;
  }
  // A new type brings its own price: the charge to the unit, the cleaner's pay and the price-list item (priceForKind).
  let kindPrice: KindPrice | null = null;
  if (typeof b?.kind === 'string') {
    if (!CLEAN_KINDS.includes(b.kind)) return fail('VALIDATION', 'Pick a cleaning kind.', 422, { kind: 'Basic, deep or light clean.' });
    if (b.kind !== t.kind) {
      const priced = await priceForKind(env, id, b.kind);
      if (priced && 'refused' in priced) return fail('PERIOD_LOCKED', priced.refused, 409);
      kindPrice = priced;
    }
    sets.push('kind = ?'); args.push(b.kind);
    before.kind = t.kind; after.kind = b.kind;
  }

  if (b?.amount !== undefined) {
    if (!(await hasCleanPrices(env))) return fail('NOT_CONFIGURED', 'Cleaning amounts need a system update from IT.', 501);
    if (b.amount !== null && (!Number.isInteger(b.amount) || b.amount < 0)) return fail('VALIDATION', 'Enter the amount, RM 0.00 or more.', 422, { amount: 'Enter the amount.' });
    const cur = await one<{ amount: number | null; unit_id: string | null; cleaning_invoice_id: string | null }>(env, 'SELECT amount, unit_id, cleaning_invoice_id FROM tasks WHERE id = ?', id);
    if (b.amount === null && !cur?.unit_id) return fail('VALIDATION', 'An external job needs its amount.', 422, { amount: 'Enter the amount.' });
    // Billed to the client (chew, 27 Nov 2026: 开了单能改金额): its invoice follows, just before the job is written.
    if (cur?.cleaning_invoice_id && b.amount !== cur.amount) reprice = { invoiceId: cur.cleaning_invoice_id, sen: Number(b.amount) };
    if (await one(env, 'SELECT 1 AS x FROM expenses WHERE task_id = ?', id)) return fail('CONFLICT', 'This clean is already charged to the unit. Change the cost on the unit instead.', 409);
    sets.push('amount = ?'); args.push(b.amount);
    before.amount = cur?.amount ?? null; after.amount = b.amount;
  }

  if (kindPrice) {
    // An amount typed in the same request wins over the new type's (a clean not charged yet).
    const cols = kindPriceColumns(kindPrice, b?.amount !== undefined);
    sets.push(...cols.sets); args.push(...cols.args);
    Object.assign(before, cols.before); Object.assign(after, cols.after);
  }

  // Who pays: the job's choice, and the clean's charge with it once it is charged.
  let payerCharge: { id: string; unit_id: string; deduct_month: string; charge_to: string; category: string; description: string | null } | null = null;
  if (b?.chargeTo !== undefined) {
    if (!isCleanPayer(b.chargeTo)) return fail('VALIDATION', 'Pick who pays: the owner or the company.', 422, { chargeTo: 'Owner or Company.' });
    if (!(await hasTaskPayer(env))) return fail('NOT_CONFIGURED', 'Who pays for a clean needs a system update from IT.', 501);
    if (!t.unit_id) return fail('VALIDATION', 'An external job is paid by its client.', 422, { chargeTo: 'An external job is paid by its client.' });
    const job = await one<{ charge_to: string | null; stay_channel: string | null }>(env, `SELECT t.charge_to, ${STAY_CHANNEL_SQL('t')} AS stay_channel FROM tasks t WHERE t.id = ?`, id);
    const c = await one<{ id: string; unit_id: string; deduct_month: string; charge_to: string; category: string; description: string | null }>(env,
      'SELECT id, unit_id, deduct_month, charge_to, category, description FROM expenses WHERE task_id = ? ORDER BY created_at LIMIT 1', id);
    const was = c ? c.charge_to : payerFor(job?.charge_to, job?.stay_channel);
    if (b.chargeTo !== was) {
      if (b.chargeTo === 'owner' && job?.stay_channel === OWNER_STAY) return fail('VALIDATION', OWN_STAY_PAYER, 422, { chargeTo: OWN_STAY_PAYER });
      if (c) {
        if (!session.manage) return fail('FORBIDDEN', 'Only people with Full Operations access can change who pays for a clean already charged to the unit.', 403);
        if (!isCleanPayer(c.charge_to)) return fail('CONFLICT', `This clean's charge is paid by another payer. Change it on the unit's costs.`, 409);
        if (await isExpenseLocked(env, c)) return fail('PERIOD_LOCKED', `The owner statement for ${monthLabel(c.deduct_month)} is final, so who pays for this clean cannot change.`, 409);
        payerCharge = c;
      }
      sets.push('charge_to = ?'); args.push(b.chargeTo);
      before.chargeTo = was; after.chargeTo = b.chargeTo;
    }
  }

  if (!sets.length) return fail('VALIDATION', 'Nothing to change.', 422);
  if (reprice) {
    const refused = await reviseInvoice(env, session, reprice.invoiceId, { amount: { id, sen: reprice.sen } });
    if (refused) return refused;
  }

  const charge = kindPrice?.charge ?? null;
  const moved = await transaction(env, async tx => {
    await run(tx, `UPDATE tasks SET ${sets.join(', ')}, updated_at = ? WHERE id = ?`, ...args, nowIso(), id);
    if (charge) await writeKindCharge(tx, session, id, charge);
    // The charge follows who pays. Made the owner's in a month whose Cleaning is locked, the expenses trigger (0303)
    // moves it to the next open month as a late bill; made The Conts', it stays where it is, off the statement.
    let now: { unit_id: string; incurred_on: string; deduct_month: string; charge_to: string; category: string; description: string | null } | null = null;
    if (payerCharge) {
      now = await one(tx, `UPDATE expenses SET charge_to = ? WHERE id = ? RETURNING unit_id, incurred_on, deduct_month, charge_to, category, description`, b.chargeTo, payerCharge.id);
      await audit(tx, {
        actorId: session.userId, actorLabel: session.fullName, action: 'expense.update', entityTable: 'expenses', entityId: payerCharge.id,
        before: { chargeTo: payerCharge.charge_to, deductMonth: payerCharge.deduct_month },
        after: { chargeTo: b.chargeTo, deductMonth: now?.deduct_month ?? payerCharge.deduct_month, taskId: id, reason: `Paid by ${CLEAN_PAYER_LABEL[b.chargeTo as 'owner' | 'the_conts']} on the cleaning job` },
      });
    }
    await audit(tx, {
      actorId: session.userId, actorLabel: session.fullName,
      action: wantsReschedule && Object.keys(after).length > 2 ? 'task.edit' : wantsReschedule ? 'task.reschedule' : 'task.edit',
      entityTable: 'tasks', entityId: id, before, after,
    });
    return now;
  });
  // What a locked Cleaning month does with the change, as PATCH /api/expenses/:id says it: the charge that followed the
  // type (the owner's only: The Conts' is on no statement), and the charge that changed who pays, before and after.
  let notice: string | null = null;
  if (payerCharge) {
    const stage = costStageOf(payerCharge.category, payerCharge.description);
    notice = (await editNotices(env,
      payerCharge.charge_to === 'owner' ? { unitId: payerCharge.unit_id, deductMonth: payerCharge.deduct_month, stage } : null,
      moved && moved.charge_to === 'owner' ? { unitId: moved.unit_id, deductMonth: moved.deduct_month, stage } : null))
      ?? (moved && moved.charge_to === 'owner' && moved.deduct_month !== payerCharge.deduct_month
        ? await costNotice(env, { unitId: moved.unit_id, incurredOn: String(moved.incurred_on).slice(0, 10), deductMonth: moved.deduct_month, category: moved.category, description: moved.description }) : null);
  } else if (charge && charge.chargeTo === 'owner') {
    notice = await editNotices(env, { unitId: charge.unitId, deductMonth: charge.deductMonth, stage: costStageOf(charge.category, charge.now.description) }, null);
  }
  return json({
    ok: true,
    charge: charge ? { was: charge.was.amount, now: charge.now.amount, description: charge.now.description } : null,
    cleanerPay: kindPrice && maySeeCleanerPay(session) ? kindPrice.cleanerPay : undefined,
    chargeTo: b?.chargeTo !== undefined ? b.chargeTo : undefined,
    notice,
  });
};
