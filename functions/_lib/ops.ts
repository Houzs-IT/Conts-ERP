import { type Env, one, all, run, json, fail, audit, nowIso } from './db';
import { numericDay } from './format';
import type { Session } from './auth';
import { notify } from './notify';
import { cleaningNotice } from './notices';
import { taskCleanersReady, currentCleaners, writeTaskCleaners } from './taskCleaners';

export const MYT_DATE = (col: string) => `to_char((${col})::timestamptz AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')`;

export const SHEET_CLEANER = (alias: string) => `NULLIF(btrim(substring(${alias}.instructions from '^Cleaner: ([^·]+)')), '')`;

export function hhmm(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Kuala_Lumpur' });
}

const fmtMin = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} m` : ''}`);

export type Sla = { state: 'on_track' | 'due' | 'overdue' | 'escalated' | 'none'; minutes: number; label: string; tone: 'success' | 'warning' | 'critical' | 'info' | 'neutral' };

export function slaFor(state: string, dueAt: string | null): Sla {
  if (state === 'resolved') return { state: 'none', minutes: 0, label: 'Done', tone: 'success' };
  if (!dueAt) return { state: 'none', minutes: 0, label: 'No deadline', tone: 'neutral' };
  const minutes = Math.round((Date.parse(dueAt) - Date.now()) / 60000);
  if (minutes < -60 || state === 'overdue') return { state: 'escalated', minutes, label: `Overdue ${fmtMin(Math.abs(minutes))}`, tone: 'critical' };
  if (minutes < 0) return { state: 'overdue', minutes, label: `Overdue ${fmtMin(-minutes)}`, tone: 'critical' };
  if (minutes < 120) return { state: 'due', minutes, label: `Due in ${fmtMin(minutes)}`, tone: 'warning' };
  return { state: 'on_track', minutes, label: 'On track', tone: 'success' };
}

export const linenSet = (bedrooms: number) => (bedrooms >= 2 ? 'Set B' : 'Set A');

export async function crew(env: Env, scope: 'housekeeping' | 'all') {
  const roles = scope === 'all' ? ['housekeeper', 'technician', 'operations_staff'] : ['housekeeper'];
  return all<{ id: string; name: string; busy: number }>(env, `
    SELECT u.id, u.full_name AS name,
           (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = u.id AND t.state NOT IN ('resolved')
              AND ${MYT_DATE('COALESCE(t.scheduled_for, t.due_at, t.created_at)')} = to_char(now() AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM-DD')) AS busy
    FROM users u WHERE u.is_active = 1 AND u.role IN (${roles.map(() => '?').join(',')}) ORDER BY u.full_name`, ...roles);
}

export async function assignTask(env: Env, session: Session, taskId: string, assigneeId: string, force: boolean): Promise<Response> {
  const task = await one<any>(env, 'SELECT id, state, assignee_id, due_at, unit_id FROM tasks WHERE id = ?', taskId);
  if (!task) return fail('NOT_FOUND', 'That task no longer exists. Refresh the list.', 404);
  if (task.state === 'resolved') return fail('CONFLICT', 'That task is already finished.', 409);

  const assignee = await one<{ id: string; full_name: string; phone: string | null }>(env,
    'SELECT id, full_name, phone FROM users WHERE id = ? AND is_active = 1', assigneeId);
  if (!assignee) return fail('NOT_FOUND', 'That person is no longer active.', 404);

  if (!force && task.due_at) {
    const clash = await all<{ id: string }>(env, `
      SELECT id FROM tasks
      WHERE assignee_id = ? AND id != ? AND state NOT IN ('resolved') AND due_at IS NOT NULL
        AND abs(extract(epoch from (due_at::timestamptz - ?::timestamptz))) < 5400`, assigneeId, taskId, task.due_at);
    if (clash.length) {
      return json({
        error: { code: 'ASSIGNEE_BUSY', message: `${assignee.full_name} has ${clash.length} overlapping ${clash.length === 1 ? 'task' : 'tasks'} around that time. Assign anyway?` },
        conflicts: clash,
      }, 409);
    }
  }

  const roster = await one<{ id: string }>(env, 'SELECT id FROM cleaners WHERE user_id = ?', assigneeId);
  await run(env, "UPDATE tasks SET assignee_id = ?, cleaner_id = ?, state = 'assigned', updated_at = ? WHERE id = ?", assigneeId, roster?.id ?? null, nowIso(), taskId);
  await writeTaskCleaners(env, taskId, [{ cleanerId: roster?.id ?? null, userId: assigneeId }], session.userId);
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'task.assign', entityTable: 'tasks', entityId: taskId,
    before: { assigneeId: task.assignee_id, state: task.state }, after: { assigneeId, state: 'assigned' },
  });
  const unit = await one<{ unit_number: string; property_name: string }>(env, `
    SELECT COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name FROM units u JOIN properties p ON p.id = u.property_id WHERE u.id = ?`, task.unit_id);
  const delivery = await notify(env, {
    template: 'field.task_assigned', recipient: assignee.phone ?? assignee.full_name, channel: 'push',
    body: `New job: ${unit ? `${unit.property_name} ${unit.unit_number}` : 'external address'}${task.due_at ? `, due ${hhmm(task.due_at)}` : ''}.`,
    entityTable: 'tasks', entityId: taskId, urgent: true,
  });
  await cleaningNotice(env, taskId, 'assigned', session.userId);
  return json({ ok: true, assigneeName: assignee.full_name, notified: delivery.state });
}

export interface RosterCleaner { id: string; full_name: string; employment_type: 'internal' | 'outsourced'; user_id: string | null; phone: string | null; busy: number }

export async function rosterByIds(env: Env, ids: string[]): Promise<RosterCleaner[] | null> {
  if (!ids.length) return [];
  const found = await all<RosterCleaner>(env,
    'SELECT id, full_name, employment_type, user_id, phone FROM cleaners WHERE is_active = 1 AND id IN (SELECT jsonb_array_elements_text(?::text::jsonb))', JSON.stringify(ids));
  if (found.length !== ids.length) return null;
  return ids.map(id => ({ ...found.find(c => c.id === id)!, busy: 0 }));
}

export function pickedCleanerIds(b: any): string[] {
  const raw: unknown[] = Array.isArray(b?.cleanerIds) ? b.cleanerIds : [b?.cleanerId];
  return [...new Set(raw.filter((x): x is string => typeof x === 'string' && !!x.trim()).map(x => x.trim()))].slice(0, 10);
}

export async function assignCleaner(env: Env, session: Session, taskId: string, cleaner: RosterCleaner, force: boolean, quiet = false): Promise<Response> {
  return assignCleaners(env, session, taskId, [cleaner], force, quiet);
}

export async function assignCleaners(env: Env, session: Session, taskId: string, cleaners: RosterCleaner[], force: boolean, quiet = false, mode: 'replace' | 'add' = 'replace'): Promise<Response> {
  const task = await one<any>(env, 'SELECT id, state, cleaner_id, assignee_id, due_at, unit_id FROM tasks WHERE id = ?', taskId);
  if (!task) return fail('NOT_FOUND', 'That task no longer exists. Refresh the list.', 404);
  const finished = task.state === 'resolved';

  const ready = await taskCleanersReady(env);
  const before = await currentCleaners(env, taskId);
  const wanted: { cleanerId: string | null; userId: string | null; name: string; c?: RosterCleaner }[] = mode === 'add'
    ? [...before.map(b => ({ cleanerId: b.cleanerId, userId: b.userId, name: b.name })), ...cleaners.filter(c => !before.some(b => b.cleanerId === c.id)).map(c => ({ cleanerId: c.id, userId: c.user_id, name: c.full_name, c }))]
    : cleaners.map(c => ({ cleanerId: c.id, userId: c.user_id, name: c.full_name, c }));
  const list = ready ? wanted : wanted.slice(0, 1);
  const added = list.filter(w => w.c && !before.some(b => b.cleanerId === w.cleanerId)).map(w => w.c!);

  if (!force && !finished && task.due_at && added.length) {
    const near = await all<{ id: string; cleaner_id: string | null; assignee_id: string | null; listed: string | null }>(env, `
      SELECT t.id, t.cleaner_id, t.assignee_id, ${ready ? `(SELECT string_agg(tc.cleaner_id, ',') FROM task_cleaners tc WHERE tc.task_id = t.id)` : 'NULL'} AS listed
      FROM tasks t
      WHERE t.id != ? AND t.state NOT IN ('resolved') AND t.due_at IS NOT NULL
        AND abs(extract(epoch from (t.due_at::timestamptz - ?::timestamptz))) < 5400`, taskId, task.due_at);
    for (const cleaner of added) {
      const clash = near.filter(t => t.cleaner_id === cleaner.id || (!!cleaner.user_id && t.assignee_id === cleaner.user_id)
        || (t.listed ?? '').split(',').includes(cleaner.id)).map(t => ({ id: t.id }));
      if (clash.length) {
        return json({
          error: { code: 'ASSIGNEE_BUSY', message: `${cleaner.full_name} has ${clash.length} overlapping ${clash.length === 1 ? 'task' : 'tasks'} around that time. Assign anyway?` },
          conflicts: clash,
        }, 409);
      }
    }
  }

  const first = list[0] ?? null;
  const state = finished ? task.state : first ? (task.state === 'in_progress' ? 'in_progress' : 'assigned') : (task.state === 'assigned' ? 'open' : task.state);
  await run(env, 'UPDATE tasks SET cleaner_id = ?, assignee_id = ?, state = ?, updated_at = ? WHERE id = ?',
    first?.cleanerId ?? null, first?.userId ?? null, state, nowIso(), taskId);
  await writeTaskCleaners(env, taskId, list, session.userId);
  const names = (xs: { name: string }[]) => xs.map(x => x.name).join(', ') || null;
  await audit(env, {
    actorId: session.userId, actorLabel: session.fullName, action: 'task.assign_cleaner', entityTable: 'tasks', entityId: taskId,
    before: { cleanerId: task.cleaner_id, assigneeId: task.assignee_id, cleaners: names(before), state: task.state },
    after: { cleanerId: first?.cleanerId ?? null, assigneeId: first?.userId ?? null, cleaners: names(list), state },
  });
  if (added.length && !finished) {
    const unit = await one<{ unit_number: string; property_name: string }>(env, `
      SELECT COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name FROM units u JOIN properties p ON p.id = u.property_id WHERE u.id = ?`, task.unit_id);
    await Promise.all(added.filter(c => c.employment_type === 'internal' && c.phone).map(cleaner => notify(env, {
      template: 'field.task_assigned', recipient: cleaner.phone!, channel: 'push',
      body: `New clean: ${unit ? `${unit.property_name} ${unit.unit_number}` : 'external address'}${task.due_at ? `, due ${hhmm(task.due_at)}` : ''}.`,
      entityTable: 'tasks', entityId: taskId, urgent: true,
    })));
    if (!quiet) await cleaningNotice(env, taskId, 'assigned', session.userId);
  }
  return json({ ok: true, assigneeName: names(list), cleaners: list.map(l => ({ cleanerId: l.cleanerId, userId: l.userId, name: l.name })) });
}

export async function resolveUnit(env: Env, ref: unknown, propertyName?: unknown): Promise<{ id: string } | 'ambiguous' | null> {
  const r = String(ref ?? '').trim();
  if (!r) return null;
  const byId = await one<{ id: string }>(env, 'SELECT id FROM units WHERE id = ?', r);
  if (byId) return byId;
  const prop = String(propertyName ?? '').trim().replace(/[%_]/g, m => '\\' + m);
  const rows = await all<{ id: string }>(env, `
    SELECT u.id FROM units u JOIN properties p ON p.id = u.property_id
    WHERE (lower(u.unit_number) = lower(?) OR lower(btrim(u.unit_code)) = lower(?)) AND (? = '' OR lower(p.name) LIKE lower(?))`, r, r, prop, `${prop}%`);
  return rows.length === 1 ? rows[0] : rows.length > 1 ? 'ambiguous' : null;
}

export function shortDate(iso: string | null): string | null {
  if (!iso) return null;
  return numericDay(iso);
}

export const refOf = (prefix: string, id: string) => `${prefix}-${id.replace(/[^A-Za-z0-9]/g, '').slice(-6).toUpperCase()}`;

export function stampMyt(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  const date = numericDay(d.toISOString());
  return `${date} ${hhmm(iso)}`;
}

export function monthsBack(today: string, count: number): string[] {
  const [y, m] = today.split('-').map(Number);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return out;
}

export const daysIn = (period: string) => { const [y, m] = period.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };

export const todayMyt = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
