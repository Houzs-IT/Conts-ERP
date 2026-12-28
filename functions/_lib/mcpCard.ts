/* What an AI Connector approval card calls the record, and the people it names (drill, 25 Dec 2026: an owner card said
 * "O1", a cleaning card said "cl-u-83f", an inventory change said "new record").
 *
 * For showing only. The stale check still compares the record exactly as it was read, so nothing here can hide a change. */

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Identity and bank fields never go on the card or into the chat, masked or not: the change is not about them. */
const PRIVATE = /^(ic|icLast4|bank.*|accountHolder)$/;
const place = (r: Obj) => [text(r.propertyName), text(r.unitNumber)].filter(Boolean).join(' ');

/** The record as the card shows it, and its name when this module knows better than its first text field. `mustName`:
 *  a removal of it is refused when there is no name to show. */
export function cardRecord(path: string, rec: Obj): { rec: Obj; name: string | null; mustName: boolean } {
  if (path === '/api/owners/:id') {
    const row = Array.isArray(rec.data) && rec.data.length === 1 && isObj(rec.data[0]) ? rec.data[0] : rec;
    return { rec: Object.fromEntries(Object.entries(row).filter(([k]) => !PRIVATE.test(k))), name: text(row.displayName) || null, mustName: true };
  }
  if (path.startsWith('/api/units/:id')) {
    // The contract page keeps the terms beside the unit, so the record stays whole there and only the name is the unit's.
    const unit = isObj(rec.unit) ? rec.unit : rec;
    return { rec: path === '/api/units/:id' ? unit : rec, name: place(unit) || text(unit.label) || null, mustName: path === '/api/units/:id' };
  }
  if (path.startsWith('/api/housekeeping/tasks/:id')) return { rec, name: place(rec) ? [place(rec), text(rec.title), text(rec.day)].filter(Boolean).join(', ') : null, mustName: false };
  if (path === '/api/inventory') return { rec, name: text(rec.name) ? [text(rec.name), place(rec)].filter(Boolean).join(', ') : null, mustName: false };
  return { rec, name: null, mustName: false };
}

/** A stored time as the clock the staff use: "2026-12-26 14:00" in Malaysia. */
function myTime(v: unknown): unknown {
  const at = typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? Date.parse(v) : NaN;
  return Number.isNaN(at) ? v : new Date(at + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
}

export type Shown = { ok: true; body: unknown; now: Obj } | { ok: false; message: string };
/** Cleaners as names, on both sides of the card. `now` replaces the current values, `body` the new ones; what is sent
 *  never changes. A cleaner who cannot be found on the active roster is refused, never shown as a bare id. */
export async function shownChanges(entryId: string, changes: unknown, rec: Obj | null, roster: () => Promise<Obj[] | null>): Promise<Shown> {
  const same: Shown = { ok: true, body: changes, now: {} };
  if (!isObj(changes)) return same;
  if (entryId === 'cleaning_job_update') {
    return { ...same, now: Object.fromEntries(['scheduledFor', 'dueAt', 'completedAt'].filter(k => k in changes && rec?.[k]).map(k => [k, myTime(rec![k])])) };
  }
  if (entryId !== 'housekeeping_tasks_assign') return same;
  const keys = ['cleanerIds', 'cleanerId', 'assigneeId'].filter(k => k in changes);
  if (!keys.length) return same;
  const current = (Array.isArray(rec?.cleaners) ? rec.cleaners : []).filter(isObj).map(c => text(c.name)).filter(Boolean).join(', ') || 'nobody';
  const body: Obj = { ...changes }, now: Obj = {};
  const ids = (k: string) => (Array.isArray(changes[k]) ? changes[k] : [changes[k]]) as unknown[];
  const rows = keys.some(k => ids(k).length) ? await roster() : [];
  if (!rows) return { ok: false, message: 'The cleaner roster could not be read, so the card could not say who is being assigned.' };
  for (const k of keys) {
    const names: string[] = [];
    for (const id of ids(k)) {
      const c = rows.find(r => r.isActive !== false && text(r[k === 'assigneeId' ? 'userId' : 'id']) !== '' && r[k === 'assigneeId' ? 'userId' : 'id'] === id);
      if (!c || !text(c.name)) return { ok: false, message: 'A cleaner given is not on the active roster, so the card could not say who it is. Look the cleaner up first.' };
      // Two people can share a name: the id, and the outside company, tell them apart.
      names.push(`${text(c.name)} (${[text(c.vendorName), String(id)].filter(Boolean).join(', ')})`);
    }
    body[k] = names.join(', ') || 'nobody';
    now[k] = current;
  }
  return { ok: true, body, now };
}
