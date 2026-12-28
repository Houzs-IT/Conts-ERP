/**
 * AI Connector: the records a bulk money action names by id (drill, 25 Dec 2026). "Create payouts" and "send statements"
 * put only internal ids on the card, so a wrong owner or month went through unseen, and nothing was compared at Approve.
 * Each id is read through the ERP's own list as the person, shown as who, month, amount and state, and read again at
 * Approve: any change refuses it. An id that cannot be read, or more records than a person can check, is refused.
 */
import { rmOf } from './mcpMoney';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
type Read = (path: string, query?: Record<string, string>) => Promise<{ ok: true; status: number; value: unknown } | { ok: false; status: number; message: string }>;

interface Rule { key: string; path: string; query: Record<string, string>; one: string; shows: readonly string[]; money: string }
const STATEMENT = { path: '/api/statements', query: { period: 'all', pageSize: '100' }, one: 'Statement', shows: ['ownerName', 'period', 'state'], money: 'netPayout' };
const PAYOUT = { path: '/api/payouts', query: { pageSize: '100' }, one: 'Payout', shows: ['ownerName', 'period', 'state'], money: 'amount' };
export const RECORD_RULES: Readonly<Record<string, Rule>> = {
  payouts_create: { key: 'statementIds', ...STATEMENT },
  statements_send: { key: 'statementIds', ...STATEMENT },
  statements_finalise: { key: 'statementIds', ...STATEMENT },
  statements_unlock_final: { key: 'statementId', ...STATEMENT },
  payouts_run: { key: 'payoutIds', ...PAYOUT },
  payouts_update: { key: 'id', ...PAYOUT },
  reservations_mark_paid_out: { key: 'ids', path: '/api/reservations', query: { view: 'all', size: '100' }, one: 'Reservation', shows: ['externalRef', 'guestName', 'channel', 'checkIn', 'checkOut', 'state'], money: 'outstanding' },
};

export const MAX_RECORDS = 200;
const CHUNK = 100;
export interface RecordLine { field: string; now: string }
export type RecordsRead = { ok: true; rows: RecordLine[]; seen: unknown[]; total: string } | { ok: false; status: number; message: string };

/** Null for an action that names no records this way. */
export async function readRecords(read: Read, entryId: string, body: unknown): Promise<RecordsRead | null> {
  const rule = RECORD_RULES[entryId];
  if (!rule) return null;
  const given = isObj(body) ? body[rule.key] : undefined;
  const list = Array.isArray(given) ? given : given === undefined || given === null ? [] : [given];
  const ids = [...new Set(list.map(x => (typeof x === 'string' || typeof x === 'number' ? String(x).trim() : '')))];
  if (!ids.length || ids.some(x => !x || x.includes(','))) return { ok: false, status: 400, message: `Give ${rule.key}: the id of each ${rule.one.toLowerCase()}.` };
  if (ids.length > MAX_RECORDS) return { ok: false, status: 400, message: `That is ${ids.length} records, more than a person can check on one card (${MAX_RECORDS} at most). Propose them in smaller groups.` };
  const byId = new Map<string, Obj>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const r = await read(rule.path, { ...rule.query, ids: ids.slice(i, i + CHUNK).join(',') });
    if (!r.ok) return { ok: false, status: r.status, message: `The records could not be read: ${r.message}` };
    const data = isObj(r.value) && Array.isArray(r.value.data) ? r.value.data : [];
    for (const x of data) if (isObj(x)) byId.set(String(x.id), x);
  }
  const lost = ids.filter(x => !byId.has(x));
  if (lost.length) return { ok: false, status: 404, message: `${lost.length} of the ${ids.length} records ${lost.length === 1 ? 'was' : 'were'} not found, or your account cannot see ${lost.length === 1 ? 'it' : 'them'}: ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ', ...' : ''}.` };
  let sum = 0, hidden = false;
  const rows = ids.map((id, i) => {
    const x = byId.get(id)!, amount = x[rule.money];
    if (typeof amount === 'number') sum += amount; else hidden = true;
    const words = rule.shows.map(k => x[k]).filter(v => v !== null && v !== undefined && v !== '').map(String);
    return { field: `${rule.one} ${i + 1}`, now: [...words, typeof amount === 'number' ? rmOf(amount) : '(amount not shown to your role)'].join(', ') };
  });
  return {
    ok: true, rows, total: hidden ? 'not shown to your role' : rmOf(sum),
    seen: ids.map(id => { const x = byId.get(id)!; return [id, ...[...rule.shows, rule.money].map(k => x[k] ?? null)]; }),
  };
}
