import { type Env, all, one, run, audit, nowIso, transientDb } from './db';
import type { Session } from './auth';
import { isPeriodLocked, isExpenseLocked } from './expenses';
import { hasCleanPrices, cleanAmounts } from './cleaningPrices';
import { monthLabel } from './stageLocks';
import { rmText } from './format';
import { hasJobInvoices } from './jobProfit';
import { rentalOnly } from './unitPurpose';
import { jobPlaceJoin } from './maintenance';
import { syncPassKeyJobs } from './passKeyJobs';
import { TASK_DAY_SQL } from './reviews';
import { hasColumn } from './auth';
import { payerFor } from '../../src/lib/cleanPayer';
import { STAY_CHANNEL_SQL, STAY_NAME_SQL } from './ownStay';
import { isUniqueViolation } from './accessRules';

export const CLEAN_KINDS = ['turnover', 'deep_clean', 'light_clean'] as const;
export const CLEAN_KINDS_SQL = `('turnover','deep_clean','light_clean')`;

/** Whether a cleaning job keeps who pays for it (tasks.charge_to, migration 0455): until then every clean is the owner's. */
export const hasTaskPayer = (env: Env) => hasColumn(env, 'tasks', 'charge_to');

/** The cleaning costs on unit `unit` with no job, dated on any of `days` (SQL expressions). One stands in for a finished
 *  clean of that day: the clean is already charged, so it is never charged again. In practice these are the owner
 *  workbook's cleans (imported with no job, each dated on the clean's own day). A second JOB the same day is a second
 *  clean and is charged too (owner, 24 Nov 2026). A cleaner's or vendor's invoice (0127) is The Conts' cost, not a
 *  charge to the unit, so it never stands in for one. `invoices`: hasJobInvoices(env). */
export const chargedWithoutJobSql = (unit: string, days: string[], invoices: boolean) =>
  `SELECT w.amount, w.incurred_on FROM expenses w WHERE w.unit_id = ${unit} AND w.category = 'cleaning' AND w.task_id IS NULL`
  + `${invoices ? ' AND w.invoice_task_id IS NULL AND w.invoice_maintenance_id IS NULL' : ''} AND w.incurred_on IN (${days.join(', ')})`;

export const CLEANING_CANCELLED = 'cleaning.cancel';
export const cleaningNotCancelledSql = (reservationIdSql: string): string =>
  `NOT EXISTS (SELECT 1 FROM audit_log l WHERE l.entity_table = 'reservations' AND l.entity_id = ${reservationIdSql} AND l.action = '${CLEANING_CANCELLED}')`;
/** Real guest stays, past or present: not cancelled, no-show or an enquiry, and not a repair block (a block holds no guest and leaves no mess). */
export const LIVE_STAY_SQL = (r: string) => `${r}.state NOT IN ('cancelled','no_show','inquiry') AND ${r}.channel != 'maintenance_block'`;

/** The standard checklist. Deep cleans add the last items. Labels are what the cleaner reads on the phone. */
const STANDARD = [
  'Change bed sheets and pillowcases',
  'Clean bathroom and toilet',
  'Restock amenities (shampoo, toilet paper)',
  'Vacuum and mop floors',
  'Empty bins, close windows, switch off aircon',
];
const DEEP_EXTRA = ['Clean inside fridge and microwave', 'Wipe windows and wash curtains'];

export function standardItems(kind: string): { key: string; label: string; sort: number }[] {
  const list = kind === 'deep_clean' ? [...STANDARD, ...DEEP_EXTRA] : STANDARD;
  return list.map((label, i) => ({ key: `std-${i + 1}`, label, sort: i + 1 }));
}

export interface ChecklistItem { key: string; label: string; done: boolean; doneAt: string | null; doneBy: string | null; custom: boolean }

/** The checklist of one clean: the standard items with their ticks, then any added by hand. */
export async function checklistOf(env: Env, taskId: string, kind: string): Promise<ChecklistItem[]> {
  const rows = await all<{ item_key: string; label: string; sort_order: number; done_at: string | null; done_by: string | null }>(env, `
    SELECT c.item_key, c.label, c.sort_order, c.done_at, u.full_name AS done_by
    FROM task_checklist_items c LEFT JOIN users u ON u.id = c.done_by
    WHERE c.task_id = ? ORDER BY c.sort_order, c.created_at`, taskId);
  const byKey = new Map(rows.map(r => [r.item_key, r]));
  const std = standardItems(kind).map(s => {
    const r = byKey.get(s.key);
    return { key: s.key, label: s.label, done: !!r?.done_at, doneAt: r?.done_at ?? null, doneBy: r?.done_by ?? null, custom: false };
  });
  const custom = rows.filter(r => r.item_key.startsWith('c-'))
    .map(r => ({ key: r.item_key, label: r.label, done: !!r.done_at, doneAt: r.done_at, doneBy: r.done_by, custom: true }));
  return [...std, ...custom];
}

const setting = async (env: Env, key: string) => (await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', key))?.value;

/** What one clean of this kind costs on this unit, in sen, and where the figure came from.
 *  Standard: the unit's own cleaning price (unit costs), else the last clean of the same kind charged on the unit,
 *  else the organisation default. Deep: the last deep clean charged on the unit, else the default. */
export async function cleanPrice(env: Env, unitId: string, kind: string): Promise<{ amount: number; source: 'unit' | 'history' | 'default' }> {
  const deep = kind === 'deep_clean';
  const unit = await one<{ amount: number }>(env, `SELECT amount FROM unit_expenses WHERE unit_id = ? AND category = ? AND amount > 0 ORDER BY sort_order LIMIT 1`, unitId, deep ? 'cleaning_deep' : 'cleaning');
  if (unit) return { amount: Number(unit.amount), source: 'unit' };
  const last = await one<{ amount: number }>(env, `
    SELECT e.amount FROM expenses e JOIN tasks t ON t.id = e.task_id
    WHERE e.unit_id = ? AND e.category = 'cleaning' AND e.amount > 0 AND t.kind ${deep ? "= 'deep_clean'" : "!= 'deep_clean'"}
    ORDER BY e.incurred_on DESC LIMIT 1`, unitId);
  if (last) return { amount: Number(last.amount), source: 'history' };
  const def = Number(await setting(env, deep ? 'operations.cleaningPriceDeep' : 'operations.cleaningPriceStandard'));
  return { amount: Number.isInteger(def) && def >= 0 ? def : deep ? 13800 : 8000, source: 'default' };
}

/** Charges a finished clean to its unit once (category cleaning), dated the day it was finished (today, unless `day` says
 *  otherwise): that date decides the month and the owner statement it lands on. Paid by whoever the job names (Paid by on
 *  the job, migration 0455): the owner, else The Conts, whose charge stays on the unit's costs as the record and never
 *  reaches the owner statement. After the owner's own stay it is always that record (payerFor). Skipped when the
 *  clean already has an expense, when the unit already carries a cleaning expense with no job that day or on the
 *  clean's own day (the owner workbook import records cleans too: chargedWithoutJobSql), or when that month's statement
 *  is final. A dropped connection is tried again twice (31 Dec 2026: one drop lost the charge, and finishing the job
 *  again does nothing once it is finished). Every try carries the same expense id and looks for the charge first, so a
 *  save whose answer was lost is found, never made twice. Never throws: the clean is already finished. */
export async function chargeClean(env: Env, session: Session, task: CleanToCharge, day = mytToday()): Promise<CleanCharge> {
  const once: ChargeTry = { id: crypto.randomUUID() };
  const started = Date.now();
  let error: unknown;
  for (let tries = 1; ; tries++) {
    try {
      return await chargeCleanOnce(env, session, task, day, once);
    } catch (e) {
      error = e;
      // Not inside a transaction (it is over once its connection is), nor after 10 s: somebody is waiting on the button.
      if (env.TX || tries === 3 || !transientDb(e) || Date.now() - started > 10_000) break;
      await new Promise(done => setTimeout(done, 300 * tries));
    }
  }
  const dropped = !env.TX && transientDb(error);
  if (dropped) {
    // The last try may have been saved too, with only its answer lost: told it failed, somebody would add the cost by hand.
    const row = await one<SavedCharge>(env, `SELECT ${SAVED_COLS} FROM expenses WHERE id = ?`, once.id).catch(() => null);
    if (row) return chargeSaved(env, session, task, day, once, row);
  }
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.clean_charge_failed', entityTable: 'tasks', entityId: task.id, after: { error: error instanceof Error ? error.message : String(error) } }).catch(() => {});
  return { amount: 0, created: false, reason: dropped
    ? "the connection dropped while saving. Check the unit's costs before adding it by hand" : 'the charge could not be saved' };
}

interface CleanToCharge { id: string; unit_id: string; kind: string; title: string }
interface CleanCharge { amount: number; created: boolean; reason: string | null; rolledTo?: string | null }
/** What every try of one charge shares: the expense's id, where the price came from as the first try saw it (that try
 *  may have written the price on the job, which a later one would read as typed there), and the price it is saving. */
interface ChargeTry { id: string; source?: 'job' | 'unit' | 'table'; price?: { amount: number; source: string } }

interface SavedCharge { id: string; amount: number; deduct_month: string; charge_to: string }
const SAVED_COLS = 'id, amount, deduct_month, charge_to';

/** This charge's own row is saved: its history line, and the answer. */
async function chargeSaved(env: Env, session: Session, task: CleanToCharge, day: string, once: ChargeTry, row: Omit<SavedCharge, 'id'>): Promise<CleanCharge> {
  const amount = Number(row.amount);
  await audit(env, { actorId: session.userId, actorLabel: session.fullName, action: 'expense.create', entityTable: 'expenses', entityId: once.id, after: { unitId: task.unit_id, taskId: task.id, category: 'cleaning', amount, source: once.price?.source, chargeTo: row.charge_to } });
  return { amount, created: true, reason: null, rolledTo: row.deduct_month !== day.slice(0, 7) ? row.deduct_month : null };
}

async function chargeCleanOnce(env: Env, session: Session, task: CleanToCharge, day: string, once: ChargeTry): Promise<CleanCharge> {
  // The clean's own amount (typed on the job) or the price table's, kept on the job as charged; none set: the old pricing.
  let set: { amount: number; source: 'job' | 'unit' | 'table' } | null = null;
  if (await hasCleanPrices(env)) {
    // Priced on the clean's own day, so a price change dated later never reaches it.
    const own = await one<{ amount: number | null; cleaner_pay: number | null; day_at: string | null }>(env,
      'SELECT amount, cleaner_pay, COALESCE(scheduled_for, due_at, created_at) AS day_at FROM tasks WHERE id = ?', task.id);
    const p = await cleanAmounts(env, task.unit_id, task.kind, own?.day_at);
    const amount = own?.amount ?? p.external, pay = own?.cleaner_pay ?? p.internal;
    once.source ??= own?.amount != null ? 'job' : p.source ?? 'table';
    if (p.itemId !== undefined) await run(env, 'UPDATE tasks SET amount = ?, cleaner_pay = ?, service_item_id = COALESCE(service_item_id, ?) WHERE id = ?', amount, pay, p.itemId, task.id);
    else await run(env, 'UPDATE tasks SET amount = ?, cleaner_pay = ? WHERE id = ?', amount, pay, task.id);
    if (amount != null) set = { amount: Number(amount), source: once.source };
  }
  const saved = (row: Omit<SavedCharge, 'id'>) => chargeSaved(env, session, task, day, once, row);
  const existing = await one<SavedCharge>(env, `SELECT ${SAVED_COLS} FROM expenses WHERE task_id = ? ORDER BY (id = ?) DESC LIMIT 1`, task.id, once.id);
  // An earlier try of this same charge was saved and only its answer was lost.
  if (existing?.id === once.id) return saved(existing);
  if (existing) return { amount: Number(existing.amount), created: false, reason: 'already charged' };
  /* Only an IMPORTED clean (the owner workbook's, with no job) stands in for this one: a second job the same day is a
     second clean and is charged too (owner, 24 Nov 2026). Looked for on the day charged and on the clean's own day:
     the workbook dated each clean on its own day, and 68 October cleans were only closed on 2 Nov, so a charge dated
     the day the job was closed would have charged their owners twice (3 Dec 2026). */
  const sameDay = await one<{ amount: number; incurred_on: string }>(env,
    `${chargedWithoutJobSql('?', ['?', `(SELECT ${TASK_DAY_SQL('t')} FROM tasks t WHERE t.id = ?)`], await hasJobInvoices(env))} LIMIT 1`,
    task.unit_id, day, task.id);
  if (sameDay) return { amount: Number(sameDay.amount), created: false,
    reason: sameDay.incurred_on === day ? 'a clean is already charged on this unit today' : 'a clean is already charged on this unit on the day of this clean' };
  const price = once.price = set ?? await cleanPrice(env, task.unit_id, task.kind);
  if (await isPeriodLocked(env, task.unit_id, day)) return { amount: price.amount, created: false, reason: "this month's owner statement is already final" };
  if (price.amount <= 0) return { amount: 0, created: false, reason: 'no price' };
  const job = await one<{ charge_to: string | null; stay_channel: string | null }>(env,
    `SELECT ${(await hasTaskPayer(env)) ? 't.charge_to' : 'NULL::text'} AS charge_to, ${STAY_CHANNEL_SQL('t')} AS stay_channel FROM tasks t WHERE t.id = ?`, task.id);
  const chargeTo = payerFor(job?.charge_to, job?.stay_channel);
  // A month whose deductions are locked (owner statement close) takes no new owner cost: the charge goes on the next
  // open month (the expenses trigger, migration 0303), as a late bill. One The Conts pays stays in its own month.
  try {
    const row = await one<SavedCharge>(env, `
      INSERT INTO expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, charge_to, created_by, created_at)
      VALUES (?, ?, ?, 'cleaning', ?, ?, 'MYR', ?, ?, ?, ?) RETURNING ${SAVED_COLS}`,
      once.id, task.unit_id, task.id, chargeLabel(task.kind), price.amount, day, chargeTo, session.userId, nowIso());
    return await saved(row ?? { amount: price.amount, deduct_month: day.slice(0, 7), charge_to: chargeTo });
  } catch (e) {
    // Another caller charged this job between the look-up above and this insert (one cleaning charge per job, 0468), or
    // an earlier try of this one was still being saved then.
    if (!isUniqueViolation(e)) throw e;
    const won = await one<SavedCharge>(env, `SELECT ${SAVED_COLS} FROM expenses WHERE task_id = ? AND category = 'cleaning' LIMIT 1`, task.id);
    if (won?.id === once.id) return saved(won);
    return { amount: Number(won?.amount ?? price.amount), created: false, reason: 'already charged' };
  }
}

/** How a clean's charge to its unit reads: a light clean is charged as a basic one. */
export const chargeLabel = (kind: string): string => (kind === 'deep_clean' ? 'Deep clean' : 'Basic clean');
const CHARGE_LABELS = new Set(['Basic clean', 'Deep clean']);

/** A clean's figures once it is another type, and the charge that follows them (priceForKind). */
export interface KindPrice {
  /** What the job keeps: the owner charge and the cleaner's pay (sen), both null for a clean priced when it is finished. */
  amount: number | null;
  cleanerPay: number | null;
  /** The price-list item of the new type, when prices come from the service list (0127). */
  itemId?: string | null;
  was: { amount: number | null; cleanerPay: number | null };
  /** The clean's charge to its unit, when its amount or wording changes. */
  charge: { id: string; unitId: string; deductMonth: string; category: string; chargeTo: string;
    was: { amount: number; description: string | null }; now: { amount: number; description: string | null } } | null;
}

/** A clean whose type changes is priced as the new type (chew, 7 Dec 2026: "从dc变bs，从bs变dc，价钱也要跟着更新"): its
 *  charge to the unit, the cleaner's pay and its price-list item become what chargeClean would have set had it been
 *  that type when finished, the price list on the clean's own day. A charge still worded as the type ("Basic clean",
 *  "Deep clean") takes the new type's word; one typed by hand keeps its wording. A clean neither finished nor charged
 *  keeps no figures: it is priced when it is finished, by the type it has then. Null for an external job (its amount is
 *  its own) and before migration 0126. Refused (a sentence) when the charge would change and the owner statement that
 *  deducts it is final. A month whose Cleaning is locked keeps its locked figure and the difference goes to the next
 *  open month, as with any change to a cost (PATCH /api/expenses/:id). Reads only: the caller writes it. */
export async function priceForKind(env: Env, taskId: string, kind: string): Promise<KindPrice | { refused: string } | null> {
  if (!(await hasCleanPrices(env))) return null;
  const t = await one<{ unit_id: string | null; state: string; amount: number | null; cleaner_pay: number | null; day_at: string }>(env,
    'SELECT unit_id, state, amount, cleaner_pay, COALESCE(scheduled_for, due_at, created_at) AS day_at FROM tasks WHERE id = ?', taskId);
  if (!t?.unit_id) return null;
  const was = { amount: t.amount == null ? null : Number(t.amount), cleanerPay: t.cleaner_pay == null ? null : Number(t.cleaner_pay) };
  const p = await cleanAmounts(env, t.unit_id, kind, t.day_at);
  const item = p.itemId !== undefined ? { itemId: p.itemId } : {};
  const c = await one<{ id: string; unit_id: string; amount: number; description: string | null; deduct_month: string; category: string; charge_to: string }>(env,
    `SELECT id, unit_id, amount, description, deduct_month, category, charge_to FROM expenses WHERE task_id = ? AND category = 'cleaning' ORDER BY created_at LIMIT 1`, taskId);
  if (!c && t.state !== 'resolved') return { amount: null, cleanerPay: null, ...item, was, charge: null };
  const out: KindPrice = { amount: p.external, cleanerPay: p.internal, ...item, was, charge: null };
  if (!c) return out;
  // As chargeClean: the price list's figure, else the old pricing. Read before the type is written, so this clean's own
  // charge is not taken as the unit's last clean of the new type.
  const amount = p.external ?? (await cleanPrice(env, t.unit_id, kind)).amount;
  const description = c.description != null && CHARGE_LABELS.has(c.description) ? chargeLabel(kind) : c.description;
  if (Number(c.amount) === amount && description === c.description) return out;
  if (await isExpenseLocked(env, { unit_id: c.unit_id, deduct_month: c.deduct_month })) {
    return { refused: `The owner statement for ${monthLabel(c.deduct_month)} is final, so this clean's charge of ${rmText(Number(c.amount))} cannot change. The type stays as it was.` };
  }
  out.charge = { id: c.id, unitId: c.unit_id, deductMonth: c.deduct_month, category: c.category, chargeTo: c.charge_to,
    was: { amount: Number(c.amount), description: c.description }, now: { amount, description } };
  return out;
}

/** The job's columns that priceForKind's answer sets, with what its history records. `typedAmount`: an amount sent in the
 *  same request, which wins over the new type's. */
export function kindPriceColumns(kp: KindPrice, typedAmount: boolean) {
  const sets: string[] = [], args: unknown[] = [], before: Record<string, unknown> = {}, after: Record<string, unknown> = {};
  if (!typedAmount) {
    sets.push('amount = ?'); args.push(kp.amount);
    if (kp.amount !== kp.was.amount) { before.amount = kp.was.amount; after.amount = kp.amount; }
  }
  sets.push('cleaner_pay = ?'); args.push(kp.cleanerPay);
  if (kp.cleanerPay !== kp.was.cleanerPay) { before.cleanerPay = kp.was.cleanerPay; after.cleanerPay = kp.cleanerPay; }
  if (kp.itemId !== undefined) { sets.push('service_item_id = ?'); args.push(kp.itemId); }
  return { sets, args, before, after };
}

/** Writes the charge that follows a clean's new type (priceForKind), with its line in the charge's history. */
export async function writeKindCharge(env: Env, actor: { userId: string; fullName: string }, taskId: string,
  charge: NonNullable<KindPrice['charge']>, source?: string): Promise<void> {
  await run(env, 'UPDATE expenses SET amount = ?, description = ? WHERE id = ?', charge.now.amount, charge.now.description, charge.id);
  await audit(env, {
    actorId: actor.userId, actorLabel: actor.fullName, action: 'expense.update', entityTable: 'expenses', entityId: charge.id,
    before: { amount: charge.was.amount, description: charge.was.description },
    after: { amount: charge.now.amount, description: charge.now.description, taskId, reason: 'cleaning type changed' }, source,
  });
}

/** A stay's start or end as an instant: day + HH:MM in Malaysia. */
export const stayInstant = (day: string, hm: string | null, fallback: string) => `${day}T${hm && /^\d{2}:\d{2}$/.test(hm) ? hm : fallback}:00+08:00`;

export interface Overlap { reservationId: string; guestName: string; checkIn: string; checkOut: string; checkInTime: string; checkOutTime: string; state: string }

/** Guest stays on the unit that overlap [from, to). A guest who has checked out no longer counts. */
export async function staysOverlapping(env: Env, unitId: string, from: string, to: string): Promise<Overlap[]> {
  const rows = await all<any>(env, `
    SELECT r.id, r.state, r.check_in, r.check_out, COALESCE(NULLIF(r.check_in_time, ''), '15:00') AS cin, COALESCE(NULLIF(r.check_out_time, ''), '11:00') AS cout,
           ${STAY_NAME_SQL('r', 'g')} AS guest_name
    FROM reservations r LEFT JOIN guests g ON g.id = r.guest_id
    WHERE r.unit_id = ? AND r.state IN ('pending','confirmed','checked_in') AND r.channel != 'maintenance_block'
      AND (r.check_in || 'T' || COALESCE(NULLIF(r.check_in_time, ''), '15:00') || ':00+08:00')::timestamptz < ?::timestamptz
      AND (r.check_out || 'T' || COALESCE(NULLIF(r.check_out_time, ''), '11:00') || ':00+08:00')::timestamptz > ?::timestamptz
    ORDER BY r.check_in`, unitId, to, from);
  return rows.map(r => ({ reservationId: r.id, guestName: r.guest_name, checkIn: r.check_in, checkOut: r.check_out, checkInTime: r.cin, checkOutTime: r.cout, state: r.state }));
}

/** staysOverlapping for many windows in one statement (performance, 12 Nov 2026: the Maintenance list and the Cleaning
 *  board asked once per repair window, one after another). Same stays, same order, keyed by `key`. */
export async function staysOverlappingMany(env: Env, asks: { key: string; unitId: string; from: string; to: string }[]): Promise<Map<string, Overlap[]>> {
  const out = new Map<string, Overlap[]>();
  if (!asks.length) return out;
  const rows = await all<any>(env, `
    SELECT q.k, r.id, r.state, r.check_in, r.check_out, COALESCE(NULLIF(r.check_in_time, ''), '15:00') AS cin, COALESCE(NULLIF(r.check_out_time, ''), '11:00') AS cout,
           ${STAY_NAME_SQL('r', 'g')} AS guest_name
    FROM jsonb_to_recordset(?::text::jsonb) AS q(k text, u text, f text, t text)
    JOIN reservations r ON r.unit_id = q.u
    LEFT JOIN guests g ON g.id = r.guest_id
    WHERE r.state IN ('pending','confirmed','checked_in') AND r.channel != 'maintenance_block'
      AND (r.check_in || 'T' || COALESCE(NULLIF(r.check_in_time, ''), '15:00') || ':00+08:00')::timestamptz < q.t::timestamptz
      AND (r.check_out || 'T' || COALESCE(NULLIF(r.check_out_time, ''), '11:00') || ':00+08:00')::timestamptz > q.f::timestamptz
    ORDER BY q.k, r.check_in`, JSON.stringify(asks.map(a => ({ k: a.key, u: a.unitId, f: a.from, t: a.to }))));
  for (const r of rows) {
    const list = out.get(r.k) ?? [];
    list.push({ reservationId: r.id, guestName: r.guest_name, checkIn: r.check_in, checkOut: r.check_out, checkInTime: r.cin, checkOutTime: r.cout, state: r.state });
    out.set(r.k, list);
  }
  return out;
}

/** Windows still to come on a unit (not a booking's own) are checked against its stays; finished ones are not. */
const checksStays = (r: { unit_id: string | null; source: string | null; ends_at: string }, now: number) =>
  !!r.unit_id && r.source !== 'booking' && Date.parse(r.ends_at) > now;

export interface RepairWindow { id: string; issueId: string; startsAt: string; endsAt: string; note: string | null; overlaps: Overlap[] }

/** Repair windows of these jobs, each with the stays it overlaps (only for windows not yet over). */
export async function windowsFor(env: Env, issueIds: string[]): Promise<Map<string, RepairWindow[]>> {
  const out = new Map<string, RepairWindow[]>();
  if (!issueIds.length) return out;
  const rows = await all<any>(env, `
    SELECT w.id, w.issue_id, w.starts_at, w.ends_at, w.note, m.unit_id, m.source
    FROM maintenance_windows w JOIN maintenance_issues m ON m.id = w.issue_id
    WHERE w.issue_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) ORDER BY w.starts_at`, JSON.stringify(issueIds));
  const now = Date.now();
  const stays = await staysOverlappingMany(env, rows.filter(r => checksStays(r, now)).map(r => ({ key: r.id, unitId: r.unit_id, from: r.starts_at, to: r.ends_at })));
  for (const r of rows) {
    const overlaps = checksStays(r, now) ? stays.get(r.id) ?? [] : [];
    const list = out.get(r.issue_id) ?? [];
    list.push({ id: r.id, issueId: r.issue_id, startsAt: r.starts_at, endsAt: r.ends_at, note: r.note ?? null, overlaps });
    out.set(r.issue_id, list);
  }
  return out;
}

/** Repair windows that touch one Malaysian day, with their job and unit, for Cleaning and Today. */
export async function windowsOnDay(env: Env, day: string) {
  const from = `${day}T00:00:00+08:00`, to = `${day}T23:59:59+08:00`;
  const placeJoin = await jobPlaceJoin(env);
  const rows = await all<any>(env, `
    SELECT w.id, w.issue_id, w.starts_at, w.ends_at, w.note, m.title, m.state, m.urgency, m.category, m.vendor_name, m.unit_id, m.source,
           COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.id AS property_id, p.name AS property_name
    FROM maintenance_windows w JOIN maintenance_issues m ON m.id = w.issue_id
    ${placeJoin}
    WHERE m.state != 'resolved' AND w.starts_at::timestamptz <= ?::timestamptz AND w.ends_at::timestamptz >= ?::timestamptz
    ORDER BY w.starts_at`, to, from);
  const now = Date.now();
  const stays = await staysOverlappingMany(env, rows.filter(r => checksStays(r, now)).map(r => ({ key: r.id, unitId: r.unit_id, from: r.starts_at, to: r.ends_at })));
  const out = [];
  for (const r of rows) {
    out.push({
      id: r.id, issueId: r.issue_id, startsAt: r.starts_at, endsAt: r.ends_at, note: r.note ?? null,
      title: r.title, state: r.state, urgency: r.urgency, category: r.category, assigneeName: r.vendor_name ?? null,
      unitId: r.unit_id, unitNumber: r.unit_number, buildingId: r.property_id, propertyName: r.property_name,
      overlaps: checksStays(r, now) ? stays.get(r.id) ?? [] : [],
    });
  }
  return out;
}

/** Malaysian calendar day today. */
export const mytToday = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
export const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * Every live checkout of a rental unit gets its turnover cleaning job without anyone pressing Plan (lead, 18 Oct 2026):
 * imported and channel reservations never passed through a screen that made one, so the board showed dozens of
 * "checkouts with no cleaning job". Same job as POST /housekeeping/plan makes. An owner's own stay gets one too (chew
 * agreed, 22 Dec 2026): what it charges is only a record on the unit (chargeClean). Idempotent: a stay that already has a
 * clean, or a unit with a clean on that day, is skipped. Never for a checkout before today, nor for a repair or other
 * block. At most `limit` jobs per call, soonest checkout first, so a backlog clears over a few calls without one request
 * doing it all. Returns how many jobs it made; failures never reach the caller.
 */
export async function ensureTurnovers(env: Env, scope: { from: string; to: string } | { reservationIds: string[] }, limit = 200): Promise<number> {
  try {
    await syncPassKeyJobs(env, scope, limit);
    const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const ids = 'reservationIds' in scope ? scope.reservationIds.filter(Boolean) : null;
    if (ids && !ids.length) return 0;
    const from = ids ? today : (scope as { from: string }).from < today ? today : (scope as { from: string }).from;
    const to = ids ? '9999-12-31' : (scope as { to: string }).to;
    if (to < from) return 0;
    const rental = await rentalOnly(env, 'u');
    const day = `to_char((COALESCE(t.scheduled_for, t.due_at, t.created_at))::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')`;
    const now = nowIso();
    const created = await all<{ id: string; reservation_id: string }>(env, `
      INSERT INTO tasks (id, unit_id, reservation_id, kind, state, title, scheduled_for, due_at, next_guest_at, requires_photo, created_at, updated_at)
      SELECT gen_random_uuid()::text, r.unit_id, r.id, 'turnover', 'open', 'Turnover after check-out',
             r.check_out || 'T' || COALESCE(NULLIF(r.check_out_time, ''), '11:00') || ':00+08:00',
             CASE WHEN n.check_in_time IS NOT NULL THEN r.check_out || 'T' || n.check_in_time || ':00+08:00' END,
             CASE WHEN n.check_in_time IS NOT NULL THEN r.check_out || 'T' || n.check_in_time || ':00+08:00' END,
             1, ?, ?
      FROM reservations r
      JOIN units u ON u.id = r.unit_id
      LEFT JOIN LATERAL (
        SELECT x.check_in_time FROM reservations x WHERE x.unit_id = r.unit_id AND x.check_in = r.check_out AND x.id != r.id AND ${LIVE_STAY_SQL('x')} LIMIT 1
      ) n ON TRUE
      WHERE r.check_out >= ? AND r.check_out <= ? ${ids ? 'AND r.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))' : ''}
        AND ${LIVE_STAY_SQL('r')}${rental}
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.reservation_id = r.id AND t.kind IN ${CLEAN_KINDS_SQL})
        AND NOT EXISTS (SELECT 1 FROM tasks t WHERE t.unit_id = r.unit_id AND t.kind IN ${CLEAN_KINDS_SQL} AND ${day} = r.check_out)
        AND ${cleaningNotCancelledSql('r.id')}
      ORDER BY r.check_out, r.id
      LIMIT ${Math.max(1, Math.min(500, Math.floor(limit)))}
      RETURNING id, reservation_id`, now, now, from, to, ...(ids ? [JSON.stringify(ids)] : []));
    if (created.length) {
      await run(env, `
        INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, after_state, source, occurred_at)
        SELECT NULL, 'System', 'housekeeping.plan', 'tasks', x->>'taskId', jsonb_build_object('reservationId', x->>'reservationId', 'via', 'auto')::text, 'system', ?
        FROM jsonb_array_elements(?::text::jsonb) x`,
        now, JSON.stringify(created.map(c => ({ taskId: c.id, reservationId: c.reservation_id }))));
    }
    return created.length;
  } catch (e) {
    console.error('ensureTurnovers failed', e);
    return 0;
  }
}

/**
 * A stay whose dates moved or that was cancelled no longer leaves on the day its automatic turnover job was made for:
 * that job is removed when nobody has touched it (still open, no cleaner, not started, no photo), and a moved stay gets
 * one on its new checkout day. A job someone is already on is kept for the office to sort out. Never throws.
 */
export async function replanTurnover(env: Env, reservationId: string, live: boolean): Promise<void> {
  try {
    const gone = await all<{ id: string }>(env, `
      DELETE FROM tasks t WHERE t.reservation_id = ? AND t.kind = 'turnover' AND t.state = 'open'
        AND t.assignee_id IS NULL AND t.cleaner_id IS NULL AND t.started_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.task_id = t.id)
        AND NOT EXISTS (SELECT 1 FROM task_cleaners c WHERE c.task_id = t.id)
      RETURNING t.id`, reservationId);
    if (gone.length) await audit(env, { actorId: null, actorLabel: 'System', action: 'task.remove', entityTable: 'reservations', entityId: reservationId, after: { removed: gone.map(g => g.id), reason: live ? 'dates moved' : 'reservation cancelled' } });
    if (live) await ensureTurnovers(env, { reservationIds: [reservationId] });
    else await syncPassKeyJobs(env, { reservationIds: [reservationId] });
  } catch (e) {
    console.error('replanTurnover failed', e);
  }
}
