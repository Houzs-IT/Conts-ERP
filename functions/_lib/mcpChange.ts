/**
 * AI Connector: any write in the ERP, confirm first (owner, 13 Dec 2026). The tools over the write catalog
 * (mcpCatalog.ts): list_write_actions, propose_change and its named wrappers (propose_reservation_status and the
 * others in NAMED below, each a thin call into propose_change), and the 'change' branch of confirm_action.
 *
 *   propose_change   checks the entry (not excluded), the switches (main, the module's, high-risk), the body keys, the
 *                    person's ERP access to that method + address, then reads the record AS THE PERSON (a record of
 *                    another company, or one their role cannot open, is refused here) and stores the proposal for
 *                    10 minutes: field by field "before -> after" (a new record: before none; a delete: after deleted),
 *                    the tier, a confirmationId. It writes no business data.
 *   confirm_action   the switches again. A high-risk proposal is NEVER done from the chat (security
 *                    review round 2, 14 Dec 2026): confirm_action only sends it for approval (24 hours) and says where;
 *                    the person approves or rejects it in the ERP, signed in as themselves (approveChange below, from
 *                    api/ai-connector/approvals). No code or phrase reaches the AI app. A normal one (or an approved
 *                    high-risk one) is claimed once, the record read again (changed since: refused, propose again),
 *                    and ONE in-process call made through the ERP's own route as the person (its permission and
 *                    company checks run again, and the session middleware admits only this entry: mcpActions.ts
 *                    connectorDecision). The audit trail gets a row with before, after, the confirmationId and the
 *                    action, source 'ai_connector'; the route's own and the row triggers' rows say 'ai_connector' too.
 *
 * Pure over ChangeDeps (the real I/O is in mcpActionTools.ts changeDeps), so it is unit-tested with stand-ins
 * (src/lib/mcpCatalog.test.mjs).
 */
import { UNKNOWN, outcomeOf } from './mcpOutcome';
import { COMPANY, SAY_YES, SAY_YES_THEN_APPROVE, changeLine, codeWord, fieldLabel, idEnding, plainError, valueWords } from './mcpWords';
import { MONEY_NOTE, fieldWithRm, moneyFields, moneyRefusal, withRm } from './mcpMoney';
import { type RecordLine, readRecords } from './mcpRecords';
import { NOT_OPEN_TEXT } from './mcpActions';
import { serverFault } from './mcpRedact';
import { type DryRunResult, type PlanChange, planDeletes, planFields, planLines, planRefusal } from './mcpPreview';
import { WRITE_OVERRIDES } from './mcpWriteOverrides';
import { cardRecord, shownChanges } from './mcpCard';
import { SIGN_IN_FIELD_REASON, neverFields, type RemovalRule } from './mcpOpenActions';
import { removalCard, removalGoneRefusal, removalRefusal, removalSetCard, removalSummaryLines, type RemovalCard } from './mcpRemoval';
import { secretBodyRefusal, secretNoun, typedSecretRefusal, withTypedSecret } from './mcpTypedSecret';
import { alsoHappens } from './mcpAlsoHappens';
import { titleLine } from './mcpTitles';
import {
  CATALOG, MODULE_LABELS, WRITE_MODULES, bodyAllowed, catalogEntry, fillPath, isWriteModule,
  approvalReplyText, hasBeforeRead, hasUnsafeText, isDeleteAction, normaliseBreaks, ownLinesRefusal, paramNames, payloadTextRefusal, switchRefusal, tierFor, tierWatchKeys, tierWithBefore, valueRefusal, type CatalogEntry, type Tier,
} from './mcpCatalog';

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const cut = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export const NOT_SET_UP = 'Changes by the AI are not set up on this system yet. Tell IT.';
const CONFIRM_NOTE = 'Show this summary to the person word for word and ask them to confirm. Only call confirm_action after they explicitly say yes. It lapses in 10 minutes.';
const HIGH_NOTE = 'High risk: this is never done from the chat. After the person says yes, confirm_action sends it to them for approval in The Conts ERP (System > AI Connector, "AI actions waiting for your approval", or the link given), where they click Approve within 24 hours.';
const approveText = (origin: string, expiresAt: string) => approvalReplyText(origin, expiresAt);

export type ReadResult = { ok: true; status: number; value: unknown } | { ok: false; status: number; message: string };
export interface ChangeSwitches { main: boolean; modules: Record<string, boolean>; high: boolean }

export interface ChangeDeps {
  /** Whether migration 0475 is applied (and 0380 before it). */
  ready: () => Promise<boolean>;
  switches: () => Promise<ChangeSwitches>;
  /** The ERP's own gate for this method + address, as the session middleware applies it to the person. */
  can: (method: string, path: string) => Promise<boolean>;
  /** A GET as the person (the connector's read path: secrets and what their role does not see are masked). */
  read: (path: string, q?: Record<string, string>) => Promise<ReadResult>;
  /** The same GET, unmasked, for the high-risk stale check's hash only (re-review of 76c24ac4): never shown, never
   *  stored, never sent to the AI app. The approval page reads raw as the person too, so the two hashes compare. */
  readRaw?: (path: string, q?: Record<string, string>) => Promise<ReadResult>;
  createPending: (p: { tier: 'normal' | 'high'; actionId: string; payload: ChangePayload; summary: string }) => Promise<{ id: string; expiresAt: string }>;
  /** A proposal this connection may still confirm (claims nothing), with its stored payload. */
  peekPending: (id: string) => Promise<{ kind: string; tier: 'normal' | 'high' | null; armed: boolean; actionId: string | null; payload: unknown } | null>;
  /** Sends a high-risk proposal for approval in the ERP (once): its new expiry, or null when it is not open. */
  arm: (id: string) => Promise<string | null>;
  /** Claims a normal proposal once (single use; no daily ceiling): the row, or null. */
  consumePending: (id: string) => Promise<{ id: string; kind: string; payload: unknown; summary: string } | null>;
  /** The ERP's address, for the approval link. */
  origin?: string;
  finishPending: (id: string, outcome: 'done' | 'failed', result: string) => Promise<void>;
  /** THE one write: a single-use permit for this catalog entry, method, address and body, then the in-process call. */
  write: (confirmationId: string, req: { entryId: string; method: string; path: string; body?: unknown }) => Promise<{ status: number; body: unknown }>;
  audit: (row: { action: string; entityTable: string; entityId: string; before: unknown; after: unknown }) => Promise<void>;
  /** The dry run of a `preview` entry (mcpPreview.ts): its own route as the person, rolled back; what it would change,
   *  masked as the person's reads are. With `commitKey` (the approval) it is the real run, kept only when what it does
   *  has that key. */
  preview?: (req: { entryId: string; method: string; path: string; body?: unknown }, commitKey?: string) => Promise<DryRunResult>;
}

/** What a 'change' proposal stores: everything confirm_action needs, nothing read again from the AI app. */
export interface ChangePayload {
  entryId: string; method: string; path: string; body?: unknown; tier: 'normal' | 'high';
  readPath: string | null; readQuery: Record<string, string>; pickId: string | null; row?: ReadPlan['row'];
  /** The changes as the card says them (people by name), where that differs from what is sent. Never sent itself. */
  shown?: unknown;
  /** The fields the stale check compares (the changed ones, plus a record's updatedAt / state where it has them). */
  watch: Obj | null; before: Obj | null; label: string;
  /** The record's id for the audit row (the last :param of the address; a new record's comes from the answer). */
  entityId: string | null;
  /** A removal (owner, 22 Dec 2026): what it takes away, whether it is permanent, and the row as it was read. */
  removal?: RemovalCard | null;
  /** The route sets a password, PIN or door code: the person types it on the approval card, never the AI. */
  secret?: { kind: 'password' | 'pin' | 'code'; label: string; min: number; optional?: true } | null;
  /** The card's first line, as the approval page shows it too. */
  title?: string;
  /** What else the change does by itself, as the card says it. */
  also?: string[];
  /** A `preview` entry: the key of the records the person saw, compared with a new dry run at approval, and those
   *  records as the approval page's rows. `planNote`: why there is no list. */
  planKey?: string; planFields?: { field: string; now: unknown; after: unknown }[]; planNote?: string;
  /** The records a bulk money action names by id, as the person was shown them, and the hash Approve compares. */
  records?: { rows: RecordLine[]; total: string; hash: string } | null;
}

export type ChangeOutcome = { ok: boolean; status: number; target: string; message?: string; body?: Obj };
const no = (status: number, target: string, message: string): ChangeOutcome => ({ ok: false, status, target, message });

/* ---------- reading the record ---------- */

const LIST_KEYS = ['data', 'items', 'rows', 'results', 'list'];
function rowsOf(v: unknown, list?: string): Obj[] {
  // A named list is the only one looked in: a missing one is no rows, never another list's.
  if (list) return isObj(v) && Array.isArray(v[list]) ? (v[list] as unknown[]).filter(isObj) : [];
  if (Array.isArray(v)) return v.filter(isObj);
  if (!isObj(v)) return [];
  for (const k of LIST_KEYS) if (Array.isArray(v[k])) return (v[k] as unknown[]).filter(isObj);
  for (const x of Object.values(v)) if (Array.isArray(x) && x.some(isObj)) return x.filter(isObj);
  return [];
}

/** The record a detail read answered: the object itself, or its one wrapped object ({ reservation: {...} }). */
function recordOf(v: unknown): Obj | null {
  if (!isObj(v)) return null;
  if ('id' in v) return v;
  const inner = Object.values(v).filter(isObj);
  return inner.length === 1 ? inner[0] : v;
}

/** One field of the record, at the top or one object down (an answer may group its fields). */
function fieldOf(rec: Obj, key: string): unknown {
  if (key in rec) return rec[key];
  for (const x of Object.values(rec)) if (isObj(x) && key in x) return x[key];
  return undefined;
}

const WATCH_ALSO = ['updatedAt', 'updated_at', 'state', 'status'];
/** The watch key holding the whole record (stable JSON) for a high-risk proposal. */
const WHOLE = '__record';
/** The answer without the moment it was made. A read that wraps its record ({ generatedAt, unit, ... }) stamps the
 *  current time on every call, so hashing it refused every Approve on an owner or a unit as "someone else edited it"
 *  (drill, 25 Dec 2026). Only that stamp, and only on the wrapper: a record's own generatedAt (when a statement was
 *  made) is part of the record, and everything else in the answer, a unit's contract included, is still compared. */
const withoutStamp = (rec: unknown): unknown => {
  if (!isObj(rec) || 'id' in rec || !('generatedAt' in rec)) return rec;
  const { generatedAt: _stamp, ...rest } = rec;
  return rest;
};
/** SHA-256 (hex) of a record's stable JSON: the high-risk stale check stores only this, never the raw record. */
export async function recordHash(rec: unknown): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(stable(withoutStamp(rec)))));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}
const stable = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Obj).sort(([a], [b]) => a.localeCompare(b))) : x));
/** A record's own fields (no nested lists), for a delete's card. */
const scalarsOf = (rec: Obj): Obj => Object.fromEntries(Object.entries(rec).filter(([, v]) => v === null || typeof v !== 'object'));
function watchOf(rec: Obj, keys: string[]): Obj {
  const w: Obj = {};
  for (const k of [...keys, ...WATCH_ALSO]) { const v = fieldOf(rec, k); if (v !== undefined) w[k] = v; }
  return w;
}
const LABEL_KEYS = ['externalRef', 'reference', 'code', 'confirmationCode', 'number', 'docNo', 'name', 'fullName', 'title', 'unitNumber', 'penaltyNo', 'guestName'];
const labelOf = (rec: Obj | null, fallback: string) => {
  for (const k of LABEL_KEYS) { const v = rec ? fieldOf(rec, k) : undefined; if (typeof v === 'string' && v.trim()) return v.trim(); }
  return fallback;
};

/** Every ":name" a read refers to, wherever it stands: "/api/owners/:id/accounts", "/api/units/detail?unitId=:id". */
const readParams = (read: string): string[] => [...read.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map(m => m[1]);

const PLAIN_MEETING = ['title', 'start', 'end', 'roomId', 'organizer', 'attendees', 'notes', 'guestEmails'];
/** A value the route would refuse, said before anything is proposed. */
function valuesRefusal(e: CatalogEntry, changes: unknown): string | null {
  for (const [k, allowed] of Object.entries(e.values ?? {})) {
    if (isObj(changes) && changes[k] !== undefined && changes[k] !== null && !allowed.includes(str(changes[k]))) return `Not proposed: ${fieldLabel(k)} can only be ${allowed.map(v => codeWord(String(v))).join(', ').replace(/, ([^,]*)$/, ' or $1')}.`;
  }
  return null;
}

type ReadPlan = { path: string; query: Record<string, string>; pickId: string | null; row?: { list?: string; match?: string } };
/** The entry's "before" read for these params: its address, its query, and the id to pick from a list read. */
export function readPlan(e: CatalogEntry, params: Record<string, string>): ReadPlan | null {
  if (!e.read) return null;
  const [p, q = ''] = e.read.split('?');
  const path = fillPath(p, params);
  if (!path) return null;
  const query: Record<string, string> = {};
  for (const [k, v] of new URLSearchParams(q)) query[k] = v.startsWith(':') ? params[v.slice(1)] ?? '' : v;
  // Which row of the answer is the one being written? The address names it LAST: /owners/:id/accounts/:accountId
  // writes the account, not the owner (recheck, 23 Dec 2026: it used to take the FIRST, so a removal deep in an address
  // read, pinned and showed the parent row).
  const ids = paramNames(e.path);
  // The read resolves the record itself when it carries a :param of its own, in its address or in its query
  // (/api/units/detail?unitId=:id): then the answer IS the record and there is no row to pick.
  const readIds = readParams(e.read);
  const usesParam = readIds.length > 0;
  let pickId = !usesParam && ids.length ? params[ids[ids.length - 1]] ?? null : null;
  // A row inside a record the read resolves (a payment on a reservation, an account of an owner): pick it by the id
  // the write adds on top of the read's (owner, 22 Dec 2026: the row that would go must be the one shown).
  if (pickId === null && usesParam) {
    const extra = ids.filter(n => !readIds.includes(n));
    if (extra.length) pickId = params[extra[extra.length - 1]] ?? null;
  }
  if (e.row?.param) pickId = params[e.row.param] ?? null;
  // An empty reference is not a row: without this, "the first row whose id is empty" was pinned as the target.
  if (pickId !== null && !pickId.trim()) pickId = null;
  return { path, query, pickId, ...(e.row ? { row: { ...(e.row.list ? { list: e.row.list } : {}), ...(e.row.match ? { match: e.row.match } : {}) } } : {}) };
}
/** A row's own value for the field that identifies it. */
const rowKey = (r: Obj, match = 'id'): unknown => match.split('.').reduce<unknown>((x, k) => (isObj(x) ? x[k] : undefined), r);

async function readRecord(d: Pick<ChangeDeps, 'read'>, plan: ReadPlan): Promise<{ ok: true; rec: Obj | null } | { ok: false; status: number; message: string }> {
  const r = await d.read(plan.path, Object.keys(plan.query).length ? plan.query : undefined);
  if (!r.ok) return r;
  if (plan.pickId === null) return { ok: true, rec: recordOf(r.value) };
  return { ok: true, rec: rowsOf(r.value, plan.row?.list).find(x => str(rowKey(x, plan.row?.match)) === plan.pickId) ?? null };
}

type SetRule = NonNullable<RemovalRule['set']>;
/** The set a whole-set replace works on, as its rule names it in the read's answer; null when it is not there. */
const setRows = (v: unknown, set: SetRule): Obj[] | null => (isObj(v) ? set.list(v) : null);
/** What the approval check compares: every row that can go. The proposal and Approve hash the same thing (drill, 26 Dec
 *  2026: Approve hashed the whole answer instead, so these actions were always refused as "gone"). */
const setHash = (rows: Obj[], set: SetRule) => recordHash({ rows: rows.filter(r => (set.scope ? set.scope(r) : true)) });

/** The rows of a set this write would take away: what the card names, one by one. */
function rowsLeftOut(rows: Obj[], body: unknown, set: NonNullable<RemovalRule['set']>): Obj[] {
  return rows.filter(r => (set.scope ? set.scope(r) : true)).filter(r => set.goes(r, body));
}

/* ---------- the summary ---------- */

const NEW_RECORD = 'new record';

/** What a dry run gave a proposal: the records with their key, or why they cannot be listed. */
interface Planned { changes?: PlanChange[]; key?: string; note?: string }

/** The dry run of a proposal: the records it changes; or a note where they cannot be listed (the card then shows what
 *  is sent, as it did before there was a dry run); or a refusal, where the ERP itself says no, nothing would change, or
 *  rows would go that nobody vetted. */
async function planOf(d: ChangeDeps, e: CatalogEntry, path: string, body: unknown): Promise<Planned | { status: number; refuse: string }> {
  const note = (why: string): Planned => ({ note: `The records this changes could not be listed beforehand: ${why} Only what is sent is shown.` });
  if (!d.preview) return note('the check is not available.');
  const r = await d.preview({ entryId: e.id, method: e.method, path, body });
  if (!r.ok) {
    if (r.cannot || r.status >= 500) return note(r.message.replace(/, so it cannot be shown before it runs\. Do it in the ERP\.$|\s*Do it in the ERP\.$/, '.').replace(/\.\.$/, '.'));
    return { status: r.status === 403 ? 403 : 409, refuse: r.status === 403 ? `the ERP does not let your account do this (${r.message})` : r.message };
  }
  if (planDeletes(r.changes)) {
    const vetted = WRITE_OVERRIDES[`${e.method} ${e.path}`]?.allowDelete;
    if (vetted && r.changes.every(c => !c.action.endsWith('.delete') || vetted.tables.includes(c.table)) && !planDeletes(r.changes.filter(c => !c.action.endsWith('.delete')))) return note(`it also rewrites rows of its own (${vetted.tables.join(', ')}).`);
    return { status: 403, refuse: 'it would delete records that the approval card cannot show. Do it in the ERP.' };
  }
  if (!r.changes.length) return { status: 400, refuse: 'nothing would change: there is nothing to do.' };
  const big = planRefusal(r.changes);
  if (big) return note(r.changes.length > 1 ? `it changes ${r.changes.length} records, too many to show one by one.` : 'it is too long to show in full.');
  return { changes: r.changes, key: r.key };
}

/** The first line of the card and of the approval page (mcpTitles.ts). */
const cardTitle = (e: CatalogEntry, label: string, before: Obj | null, body: unknown, path: string) =>
  titleLine(e, { record: label === NEW_RECORD || label === e.removal?.set?.label ? '' : label, before, body, path });

export function changeSummary(e: CatalogEntry, x: { path: string; body: unknown; before: Obj | null; label: string; tier: Tier; goes?: Obj[] | null; saves?: RemovalCard['saves']; plan?: Planned | null; records?: { rows: RecordLine[]; total: string } | null }): string {
  // The first line: what is done, and to which record by the name staff use.
  const lines = [cardTitle(e, x.label, x.before, x.body, x.path), `Company: ${COMPANY}`];
  const card = e.removal?.set && x.goes ? removalSetCard(e.removal, x.goes, x.saves) : removalCard(e.removal, x.before, x.body);
  const list = (items: unknown[]) => valueWords('list', withRm(e.id, items));
  if (card) {
    lines.push(...removalSummaryLines(card, x.label));
    // A whole-set replace also says what the list it sends holds, so the two sides are both on the card.
    if (e.removal?.set && Array.isArray(x.body)) lines.push(`The list that would be saved holds ${x.body.length} row${x.body.length === 1 ? '' : 's'}: ${list(x.body)}`);
  }
  else if (e.method === 'DELETE') {
    lines.push('This record will be deleted.');
    for (const [k, v] of Object.entries(x.before ? scalarsOf(x.before) : {})) lines.push(`${fieldLabel(k)}: ${valueWords(k, fieldWithRm(e.id, k, v))} -> (deleted)`);
  }
  else if (Array.isArray(x.body)) lines.push(`New list (${x.body.length} item${x.body.length === 1 ? '' : 's'}): ${list(x.body)}`);
  else {
    const changes = isObj(x.body) ? x.body : {};
    for (const [k, v] of Object.entries(changes)) {
      const before = x.before ? fieldWithRm(e.id, k, fieldOf(x.before, k)) : undefined;
      lines.push(changeLine(k, before, fieldWithRm(e.id, k, v), !x.before));
    }
  }
  if (x.plan?.changes) lines.push(`What it changes (worked out just now by a trial run that saved nothing; ${x.plan.changes.length} record${x.plan.changes.length === 1 ? '' : 's'}):`, ...planLines(x.plan.changes), 'It is worked out again when you approve: if anything differs, nothing is done.');
  else if (x.plan?.note) lines.push(x.plan.note);
  if (x.records) lines.push(`The ${x.records.rows.length === 1 ? 'record' : `${x.records.rows.length} records`} as ${x.records.rows.length === 1 ? 'it is' : 'they are'} now, total ${x.records.total}:`, ...x.records.rows.map(r => `${r.field}: ${r.now}`));
  if (e.secret) {
    lines.push(`The ${secretNoun(e.secret.kind)} ("${e.secret.label}") is not sent by the AI: you type it yourself on the approval card in The Conts.`);
    if (e.secret.optional) lines.push(`Leave that box empty and the ${secretNoun(e.secret.kind)} this record has now is kept.`);
  }
  lines.push(...alsoHappens(e.id, { body: x.body, before: x.before, path: x.path }));
  lines.push(x.tier === 'high' ? SAY_YES_THEN_APPROVE : SAY_YES);
  return lines.join('\n');
}

/** The names behind the ids a change sends, read as the person through the record's own page. An id that cannot be
 *  read stays an id (shown as its ending). For showing only: what is sent never changes. */
const NAMED_BY: Record<string, string> = { unitId: 'units_update', unitIds: 'units_update', unit_id: 'units_update', toUnitId: 'units_update', ownerId: 'owners_update', ownerIds: 'owners_update', guestId: 'guests_update', propertyId: 'properties_update', buildingId: 'properties_update', reservationId: 'reservation_details', reservationIds: 'reservation_details' };
async function withNames(d: Pick<ChangeDeps, 'read'>, body: unknown): Promise<unknown> {
  if (!isObj(body)) return body;
  const out: Obj = { ...body };
  let reads = 0;
  for (const [k, v] of Object.entries(body)) {
    const via = NAMED_BY[k] ? catalogEntry(NAMED_BY[k]) : null;
    if (!via) continue;
    const name = async (id: unknown) => {
      if (typeof id !== 'string' || !id || reads++ >= 20) return id;
      const plan = readPlan(via, { id });
      const r = plan ? await readRecord(d, plan) : null;
      if (!r?.ok || !r.rec) return id;
      const c = cardRecord(via.path, r.rec);
      const found = c.name ?? labelOf(c.rec, '');
      return found && !hasUnsafeText(found) ? found : id;
    };
    out[k] = Array.isArray(v) ? await Promise.all(v.map(name)) : await name(v);
  }
  return out;
}

/* ---------- list_write_actions ---------- */

export async function listWriteActions(d: ChangeDeps, args: Obj): Promise<ChangeOutcome> {
  const m = args.module === undefined || args.module === '' ? null : args.module;
  if (m !== null && !isWriteModule(m)) return no(400, 'list_write_actions', `Unknown module. One of: ${WRITE_MODULES.join(', ')}.`);
  const sw = (await d.ready()) ? await d.switches() : { main: false, modules: {}, high: false };
  const entries = CATALOG.filter(e => e.tier !== 'excluded' && (m === null || e.module === m));
  const modules = WRITE_MODULES.filter(x => m === null || x === m).map(x => ({
    module: x, label: MODULE_LABELS[x], on: sw.main && !!sw.modules[x],
    normal: CATALOG.filter(e => e.module === x && e.tier === 'normal').length,
    high: CATALOG.filter(e => e.module === x && e.tier === 'high').length,
  }));
  return {
    ok: true, status: 200, target: `list_write_actions ${m ?? 'all'}`,
    body: {
      switchedOn: { main: sw.main, highRisk: sw.high }, modules,
      actions: entries.map(e => ({
        id: e.id, module: e.module, tier: e.tier, summary: e.summary, method: e.method, path: e.path,
        fields: e.body, ...(moneyFields(e).length ? { moneyInSen: moneyFields(e) } : {}), ...(e.query ? { query: e.query } : {}), ...(e.values ? { allowedValues: e.values } : {}), ...(e.highWhen ? { highRiskWhen: e.highWhen } : {}),
      })),
      money: MONEY_NOTE,
      how: 'propose_change {action_id, target: {<each :name in the path>}, changes: {<fields>}} returns a summary and a confirmationId; nothing is changed until confirm_action. Your own ERP permissions apply.',
    },
  };
}

/* ---------- propose_change ---------- */

function targetParams(e: CatalogEntry, target: unknown): Record<string, string> | null {
  const names = paramNames(e.path);
  if (!names.length) return {};
  if (typeof target === 'string' || typeof target === 'number') return names.length === 1 ? { [names[0]]: String(target).trim() } : null;
  if (!isObj(target)) return null;
  const out: Record<string, string> = {};
  for (const n of names) {
    const v = target[n] ?? (names.length === 1 ? target.id : undefined);
    if (typeof v !== 'string' && typeof v !== 'number') return null;
    out[n] = String(v).trim();
  }
  return out;
}

export async function proposeChange(d: ChangeDeps, args: Obj): Promise<ChangeOutcome> {
  const id = str(args.action_id).trim();
  const target0 = `propose_change ${cut(id, 60)}`;
  if (!(await d.ready())) return no(503, target0, NOT_SET_UP);
  const e = catalogEntry(id);
  if (!e) return no(404, target0, 'Not proposed: that is not a change the AI can make. Ask it to look at the list of changes it can make.');
  // One way to book a plain meeting, so the same request never books at once by one tool and waits for Approve by the
  // other. A repeating one, or one with a video link or reminders, only this action can do, and it keeps its Approve.
  if (e.id === 'meeting_book' && isObj(args.changes) && Object.keys(args.changes).every(k => PLAIN_MEETING.includes(k))) {
    return no(400, target0, 'Use propose_meeting to book this meeting. Nothing was prepared.');
  }
  if (e.tier === 'excluded') return no(403, target0, `Not available through the AI Connector: ${e.reason ?? 'excluded'} Do it in the ERP.`);

  // \r\n and a lone \r become \n (re-review of 76c24ac4).
  const changes = normaliseBreaks(args.changes === undefined ? {} : args.changes);
  if (e.body === 'list' ? !Array.isArray(changes) : !isObj(changes)) {
    return no(400, target0, e.body === 'list' ? 'Not proposed: this change needs a whole list. Ask the AI to send the full list.' : 'Not proposed: the AI did not say what to change and to what. Ask it to try again.');
  }
  if (!e.open && isDeleteAction(changes)) return no(403, target0, 'Not available through the AI Connector: it never deletes, removes, hides or archives anything (owner rule). Do it in the ERP.');
  // A password, PIN, code or token is never sent by an AI app, on any route (owner, 22 Dec 2026): on the routes that
  // need one, the person types it on the approval card in the ERP instead.
  const secret = secretBodyRefusal(changes, e.secret);
  if (secret) return no(403, target0, secret);
  let tier = tierFor(e, changes as Obj | unknown[]);
  if (tier === 'high' && !hasBeforeRead(e)) return no(403, target0, 'Not available through the AI Connector: this high-risk action has no read of the record before it, so its approval could not show what it changes. Do it in the ERP.');
  const sw = await d.switches();
  const off = switchRefusal(e, tier, sw);
  if (off) return no(403, target0, off);

  if (isObj(changes) && neverFields(e.method, e.path).some(k => k in changes)) return no(403, target0, `Not proposed: ${SIGN_IN_FIELD_REASON}`);
  if (!bodyAllowed(e, changes)) {
    const allowed = Array.isArray(e.body) ? e.body : [];
    const extra = isObj(changes) ? Object.keys(changes).filter(k => !allowed.includes(k)) : [];
    return no(400, target0, `Not proposed: the AI sent something this change cannot take (${extra.map(fieldLabel).join(', ') || 'a list'}). It can change: ${[...new Set(allowed.map(fieldLabel))].join(', ') || 'nothing'}.`);
  }
  if (e.method === 'PATCH' && isObj(changes) && !Object.keys(changes).length) return no(400, target0, 'Not proposed: nothing to change was given. Say what should change, and to what.');
  const wrong = valuesRefusal(e, changes);
  if (wrong) return no(400, target0, wrong);
  const big = valueRefusal(changes);
  if (big) return no(400, target0, `Not proposed: ${big}`);
  const sen = moneyRefusal(e.id, changes);
  if (sen) return no(400, target0, `Not proposed: ${sen}`);

  const params = targetParams(e, args.target);
  if (!params) return no(400, target0, 'Not proposed: the AI did not say which record. Ask it to look the record up and try again.');
  const filled = fillPath(e.path, params);
  // A :param is one plain segment (mcpCatalog.ts SAFE_PARAM; security review, 14 Dec 2026). A code with a space (a
  // contract type such as "PS GRR") cannot be addressed that way: the person changes it in The Conts itself.
  if (!filled) return no(400, target0, Object.values(params).some(v => /\s/.test(String(v ?? '').trim()))
    ? 'Not proposed: this code contains a space; change it in The Conts directly.'
    : 'Not proposed: that record number cannot be used. Ask the AI to look the record up again.');
  const q = isObj(args.query) ? args.query : {};
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (!(e.query ?? []).includes(k)) return no(400, target0, `Not proposed: this change cannot be narrowed by ${fieldLabel(k)}.`);
    qs.set(k, String(v));
  }
  const path = filled + (qs.toString() ? `?${qs}` : '');
  const target = `propose ${e.id}: ${cut(filled, 100)}`;

  // The person's own access to this write, as the session middleware will judge it (the route checks again at confirm).
  if (!(await d.can(e.method, filled))) return no(403, target, `Not allowed: your account cannot do "${e.summary}". Ask your manager for the access.`);

  // Before, read as the person: a record of another company, or one their role cannot open, stops here. An opened run,
  // import or new list has no single record to read: its card shows exactly what will be sent, and nothing else.
  const bodyId = e.row?.body && isObj(changes) ? str(changes[e.row.body]).trim() : '';
  if (e.row?.body && !bodyId) return no(400, target, `Not proposed: the AI did not say which record (${fieldLabel(e.row.body!)}). Ask it to look the record up and try again.`);
  const plan0 = e.showsSentOnly ? null : readPlan(e, params);
  const plan = plan0 && bodyId ? { ...plan0, pickId: bodyId } : plan0;
  let before: Obj | null = null;
  // A whole-set replace (PUT /api/leaves/holidays): the rows of the read that this list leaves out are the ones that
  // go, so the card names each of them. Read as the person, so a list their role cannot open stops here.
  let goes: Obj[] | null = null;
  let saves: RemovalCard['saves'];
  if (e.removal?.set && plan) {
    const r = await d.read(plan.path, Object.keys(plan.query).length ? plan.query : undefined);
    if (!r.ok) return no(r.status === 404 || r.status === 403 ? 404 : r.status, target, `The list this would replace could not be read: ${plainError(r.message, r.status)}.`);
    const rows = setRows(r.value, e.removal.set);
    if (!rows) return no(503, target, 'Not proposed: the list this would replace could not be read, so what goes could not be shown to you. Do it in the ERP.');
    goes = rowsLeftOut(rows, changes, e.removal.set);
    saves = isObj(r.value) ? e.removal.set.saves?.(changes, r.value) : undefined;
    const { key, named } = e.removal.set;
    const unseen = named ? named(changes).filter(id => !rows.some(x => str(x[key]) === id)) : [];
    if (unseen.length) return no(404, target, `Not proposed: ${unseen.length} of the rows to remove ${unseen.length === 1 ? 'is' : 'are'} not in ${e.removal.set.label} as it can be read here (this month's), so ${unseen.length === 1 ? 'it' : 'they'} could not be shown to you. Do it in the ERP.`);
  }
  if (plan && !e.removal?.set) {
    const r = await readRecord(d, plan);
    if (!r.ok) return no(r.status === 404 || r.status === 403 ? 404 : r.status, target, r.status === 404 || r.status === 403 ? 'That record was not found, or your account cannot see it.' : `The record could not be read: ${plainError(r.message, r.status)}.`);
    before = r.rec;
    // Not found (a list read that does not hold it included): refused, never proposed blind.
    if (!before) return no(404, target, 'That record was not found, or your account cannot see it (or it is not on the first page of its list). Do it in the ERP.');
  }
  // The stored record can make it high too (re-review of 76c24ac4): a meeting whose stored guests are outside the
  // company (each is emailed on a change), a reservation being reinstated from cancelled or no-show.
  // A removal is never proposed blind (owner, 22 Dec 2026): the row it would take away must have been read, as the
  // person, and have something to show on the card.
  const noRow = e.removal?.set ? (goes === null ? 'Not proposed: the list this would replace could not be read, so what goes could not be shown to you. Do it in the ERP.' : null) : removalRefusal(e, before);
  if (noRow) return no(403, target, noRow);
  // A whole-record edit may rewrite the record's own lines, never drop one (a dropped line is a delete).
  const dropped = ownLinesRefusal(e, changes as Obj | unknown[], before);
  if (dropped) return no(403, target, dropped);
  const tier1 = tierWithBefore(e, changes as Obj | unknown[], before);
  if (tier1 === 'high' && tier !== 'high') {
    if (!hasBeforeRead(e)) return no(403, target, 'Not available through the AI Connector: this change is high-risk for this record and has no read of it before. Do it in the ERP.');
    const off1 = switchRefusal(e, 'high', sw);
    if (off1) return no(403, target, off1);
    tier = 'high';
  }
  // High: a hash of the record read RAW as the person, compared at approval with the approval page's own raw read.
  let rawHash: string | null = null;
  // A whole-set replace watches the WHOLE set as the person's own raw read gives it: a row added or changed between
  // the proposal and the Approve refuses it, exactly as a changed record does.
  if (tier === 'high' && plan && e.removal?.set) {
    if (!d.readRaw) return no(503, target, 'The list could not be read for the approval check. Do it in the ERP.');
    const raw = await d.readRaw(plan.path, Object.keys(plan.query).length ? plan.query : undefined);
    if (!raw.ok) return no(404, target, 'The list could not be read for the approval check. Do it in the ERP.');
    const rows = setRows(raw.value, e.removal.set);
    if (!rows) return no(503, target, 'The list could not be read for the approval check. Do it in the ERP.');
    rawHash = await setHash(rows, e.removal.set);
  } else if (tier === 'high' && plan) {
    if (!d.readRaw) return no(503, target, 'The record could not be read for the approval check. Do it in the ERP.');
    const raw = await readRecord({ read: d.readRaw }, plan);
    if (!raw.ok || !raw.rec) return no(404, target, 'That record was not found, or your account cannot see it. Do it in the ERP.');
    rawHash = await recordHash(raw.rec);
  }
  // A bulk money action names its records by id only: each is read, as the person, and shown (mcpRecords.ts).
  let records: ChangePayload['records'] = null;
  const named = await readRecords(d.read, e.id, changes);
  if (named) {
    if (!named.ok) return no(named.status, target, `Not proposed: ${named.message}`);
    const raw = d.readRaw ? await readRecords(d.readRaw, e.id, changes) : null;
    if (!raw?.ok) return no(503, target, 'The records could not be read for the approval check. Do it in the ERP.');
    records = { rows: named.rows, total: named.total, hash: await recordHash(raw.seen) };
  }
  const keys = isObj(changes) ? Object.keys(changes) : [];
  // What the card shows (mcpCard.ts): the record itself, its real name, and people by name.
  const card = before ? cardRecord(e.path, before) : null;
  if (card?.mustName && !card.name && (e.method === 'DELETE' || e.removal)) return no(403, target, 'Not proposed: this record has no name that could be shown to you, so you could not tell what goes. Do it in the ERP.');
  const shown = await shownChanges(e.id, changes, before, async () => {
    const r = await d.read('/api/housekeeping/cleaners');
    return r.ok ? rowsOf(r.value, 'data') : null;
  });
  if (!shown.ok) return no(400, target, `Not proposed: ${shown.message}`);
  const cardBefore = card ? { ...card.rec, ...shown.now } : null;
  const bigBefore = before ? valueRefusal(Object.fromEntries(keys.map(k => [k, fieldOf(before!, k)]))) : null;
  if (bigBefore) return no(400, target, `Not proposed: the current ${bigBefore}`);
  const fallbackLabel = Object.entries(params).filter(([k]) => k !== 'action').map(([, v]) => idEnding(v)).join(' / ') || e.removal?.set?.label || NEW_RECORD;
  // A label carrying hidden or direction characters is not shown; the record's id is.
  const label0 = card?.name ?? labelOf(before, fallbackLabel);
  // An :action in the address (approve, reject, discard) is what the person decides on, so the card says it in words.
  // A person's or a job's name can be shared by two records: the end of its reference says which one.
  const shared = !!before && !hasUnsafeText(label0) && ['name', 'fullName', 'title'].some(k => fieldOf(before!, k) === label0) && !!params.id;
  const label = (hasUnsafeText(label0) ? fallbackLabel : label0) + (shared ? ` (${idEnding(params.id)})` : '') + (before && params.action ? ` (${params.action.replace(/_/g, ' ')})` : '');
  const planned = e.preview ? await planOf(d, e, path, changes) : null;
  if (planned && 'refuse' in planned) return no(planned.status, target, `Not proposed: ${planned.refuse}`);
  const named2 = await withNames(d, shown.body);
  const summary = changeSummary(e, { path, body: named2, before: cardBefore, label, tier: tier as 'normal' | 'high', goes, saves, plan: planned, records });
  const sendBody = e.method === 'DELETE' && isObj(changes) && !Object.keys(changes).length ? undefined : changes;
  const payload: ChangePayload = {
    entryId: e.id, method: e.method, path, body: sendBody, tier: tier as 'normal' | 'high',
    readPath: plan?.path ?? null, readQuery: plan?.query ?? {}, pickId: plan?.pickId ?? null, ...(plan?.row ? { row: plan.row } : {}),
    // High risk: the stale check compares the WHOLE record as read, so any change since the proposal refuses it.
    // Normal: the changed fields plus the stored ones that decided its tier (guests, state). High: the raw hash only.
    watch: tier === 'high' ? (rawHash ? { [WHOLE]: rawHash } : null) : before ? watchOf(before, [...keys, ...tierWatchKeys(e)]) : null,
    // A removal's card shows the whole row; a change, the fields it changes.
    before: cardBefore ? (e.removal || e.method === 'DELETE' ? scalarsOf(cardBefore) : Object.fromEntries(keys.map(k => [k, fieldOf(cardBefore, k) ?? null]))) : null, label,
    ...(JSON.stringify(named2) !== JSON.stringify(changes) ? { shown: named2 } : {}),
    entityId: (bodyId || (e.row?.param ? params[e.row.param] : Object.values(params).pop())) ?? null,
    removal: e.removal?.set && goes ? removalSetCard(e.removal, goes, saves) : removalCard(e.removal, cardBefore, sendBody),
    secret: e.secret ? { kind: e.secret.kind, label: e.secret.label, min: e.secret.min, ...(e.secret.optional ? { optional: true as const } : {}) } : null,
    ...(planned?.changes ? { planKey: planned.key, planFields: planFields(planned.changes) } : planned?.note ? { planNote: planned.note } : {}),
    records,
    title: cardTitle(e, label, cardBefore, sendBody, path),
    also: alsoHappens(e.id, { body: sendBody, before: cardBefore, path }),
  };
  const row = await d.createPending({ tier: tier as 'normal' | 'high', actionId: e.id, payload, summary });
  // A high-risk proposal is in the audit trail from the start: proposed (here), sent for approval, approved or
  // rejected in the ERP, and the write itself (security review round 2, item A).
  if (tier === 'high') await d.audit({ action: 'ai_connector.proposed', entityTable: e.path.split('/')[2] ?? e.module, entityId: payload.entityId ?? '-', before: payload.before, after: { confirmationId: row.id, actionId: e.id, tier, label, changes: sendBody ?? null, via: 'ai_connector' } });
  return {
    ok: true, status: 200, target,
    body: { confirmationId: row.id, tier, summary, expiresAt: row.expiresAt,
      // The codes, for the AI app: never in the words the person reads.
      actionId: e.id, target: params, fields: isObj(changes) ? Object.keys(changes) : [], instruction: tier === 'high' ? `${CONFIRM_NOTE} ${HIGH_NOTE}` : CONFIRM_NOTE },
  };
}

/* ---------- confirm_action for a 'change' ---------- */

const errorText = (b: unknown, status: number) => {
  const fault = serverFault(status, b, 'AI Connector change');
  if (fault) return fault;
  const o = isObj(b) ? b : {};
  const err = isObj(o.error) ? o.error : o;
  const said = err.message ?? o.error;
  return plainError(typeof said === 'string' ? said : '', status);
};
const createdId = (b: unknown): string => {
  const o = isObj(b) ? b : {};
  const v = o.id ?? (isObj(o.data) ? o.data.id : undefined) ?? (Array.isArray(o.ids) ? o.ids[0] : undefined);
  return str(v);
};

/** Null when the confirmation is not a catalog 'change' (the named actions go their own way). */
export async function confirmChange(d: ChangeDeps, cid: string): Promise<ChangeOutcome | null> {
  if (!(await d.ready())) return null;
  const peek = await d.peekPending(cid);
  if (!peek || peek.kind !== 'change') return null;
  const e = catalogEntry(peek.actionId);
  const tier: 'normal' | 'high' = peek.tier === 'high' ? 'high' : 'normal';
  const target = `confirm ${e?.id ?? 'change'} ${cid.slice(0, 40)}`;
  if (!e || e.tier === 'excluded') return no(403, target, 'That action is not available through the AI Connector any more.');
  const off = switchRefusal(e, tier, await d.switches());
  if (off) return no(403, target, off);

  if (tier === 'high') {
    // Never done from the chat: sent once for the person's own approval in the ERP. Nothing else, and no secret back.
    if (peek.armed) return no(409, target, 'This high-risk action already waits for approval in the ERP. Nothing more can be done from the chat: the person approves or rejects it on System > AI Connector, "AI actions waiting for your approval".');
    const expiresAt = await d.arm(cid);
    if (!expiresAt) return no(404, target, NOT_OPEN_TEXT);
    const p = peek.payload as Partial<ChangePayload> | null;
    await d.audit({ action: 'ai_connector.sent_for_approval', entityTable: e.path.split('/')[2] ?? e.module, entityId: str(p?.entityId) || '-', before: null, after: { confirmationId: cid, actionId: e.id, tier, label: str(p?.label), expiresAt, via: 'ai_connector' } });
    return { ok: true, status: 202, target: `sent for approval ${target}`, body: { done: false, awaitingApproval: true, expiresAt, message: approveText(d.origin ?? '', expiresAt) } };
  }

  const row = await d.consumePending(cid);
  if (!row || row.kind !== 'change') return no(404, target, NOT_OPEN_TEXT);
  const p = row.payload as ChangePayload;
  let outcome: ChangeOutcome;
  try {
    outcome = await runChange(d, e, row.id, p, target);
  } catch (err) {
    console.error('AI Connector change failed', e.id, err);
    outcome = no(500, target, 'Something went wrong on the ERP side; it is not known whether it was done. Check in the ERP before trying again.');
  }
  await d.finishPending(row.id, outcome.ok ? 'done' : 'failed', outcome.ok ? str(outcome.body?.message) : str(outcome.message));
  return outcome;
}

/* ---------- a high-risk action, approved or rejected in the ERP (api/ai-connector/approvals) ---------- */

/** What the approval page and its buttons need: the person's own session in the ERP, never the connector's token. */
export interface ApprovalDeps {
  switches: () => Promise<ChangeSwitches>;
  /** A GET as the signed-in person, through the ERP's own route. */
  read: ChangeDeps['read'];
  /** The one write as the signed-in person, through the ERP's own route. */
  write: ChangeDeps['write'];
  audit: ChangeDeps['audit'];
  /** Claims the proposal once if it is the person's own, sent for approval and not expired, single use, in
   *  the same SQL step: the row, or null. */
  claim: (id: string) => Promise<{ id: string; kind: string; payload: unknown; summary: string; actionId: string | null } | null>;
  /** Rejects it once (the person's own, waiting): whether it was. */
  reject: (id: string) => Promise<boolean>;
  finishPending: ChangeDeps['finishPending'];
  /** An email, meeting or Mail Center reply going outside the company (the Connect rule), sent as the person. */
  runNamed?: (kind: string, id: string, payload: unknown) => Promise<{ ok: boolean; status: number; message: string }>;
  /** A previewed action's one real call, as the signed-in person, kept only when it does what they were shown. */
  preview?: ChangeDeps['preview'];
}

/** Null when the text an approval card shows is safe to show; else why not. The SAME fields the card shows (re-review
 *  of 76c24ac4): a change's proposed values and its record name, never the read copy of the record; an email,
 *  invitation or reply's own fields. The list API marks such a row; the approval refuses it. */
export function approvalTextRefusal(kind: string, payload: unknown): string | null {
  const p = isObj(payload) ? payload : {};
  if (kind !== 'change') return payloadTextRefusal(payload);
  const body = valueRefusal(p.body ?? {}) ?? (p.shown === undefined ? null : valueRefusal(p.shown));
  if (body) return body;
  // A removal's card shows the row itself, so that row is checked too (owner, 22 Dec 2026).
  if (p.removal) {
    const row = valueRefusal(isObj(p.before) ? p.before : {});
    if (row) return `The row this would take away: ${row}`;
  }
  if (p.planFields) {
    const rows = valueRefusal({ records: p.planFields });
    if (rows) return `The records this would change: ${rows}`;
  }
  return typeof p.label === 'string' && hasUnsafeText(p.label) ? 'The record\'s name contains a hidden or control character.' : null;
}

const NOT_WAITING = 'That action is not waiting for your approval: it was approved or rejected already, it expired, or it is not yours.';

/**
 * Approve one high-risk action in the ERP, as the person themselves. `typed` is the password, PIN or door code they
 * typed on the card for a route that needs one (owner, 22 Dec 2026): it is checked here, used for that ONE write, and
 * dropped. It is never on the pending row, in the audit trail, or in anything sent back to the AI app.
 */
export async function approveChange(d: ApprovalDeps, id: string, typed?: string): Promise<ChangeOutcome> {
  const target = `approve ${id.slice(0, 40)}`;
  const row = await d.claim(id);
  if (!row) return no(404, target, NOT_WAITING);
  if (row.kind !== 'change') {
    let o: ChangeOutcome;
    const unsafe = approvalTextRefusal(row.kind, row.payload);
    if (unsafe) o = no(400, target, `Not sent: ${unsafe}`);
    else {
      try {
        const r = d.runNamed ? await d.runNamed(row.kind, row.id, row.payload) : { ok: false, status: 400, message: 'Unknown action.' };
        o = r.ok ? { ok: true, status: 200, target, body: { done: true, message: r.message } } : no(r.status, target, r.message);
      } catch (err) {
        console.error('AI Connector approved action failed', row.kind, err);
        o = no(500, target, 'Something went wrong on the ERP side; it is not known whether it was sent. Check Mail Center or Meetings before trying again.');
      }
    }
    await d.audit({ action: 'ai_connector.approved', entityTable: 'mcp_pending_actions', entityId: row.id, before: null, after: { confirmationId: row.id, kind: row.kind, result: o.ok ? 'done' : str(o.message) } });
    await d.finishPending(row.id, o.ok ? 'done' : 'failed', o.ok ? str(o.body?.message) : str(o.message));
    return o;
  }
  const e = catalogEntry(row.actionId ?? '');
  const p = row.payload as ChangePayload;
  let outcome: ChangeOutcome;
  const unsafe = p ? approvalTextRefusal('change', p) : 'The stored action is not readable.';
  if (!e || e.tier === 'excluded' || !hasBeforeRead(e)) outcome = no(403, target, 'That action is not available through the AI Connector any more. Nothing was changed.');
  else if (unsafe) outcome = no(400, target, `Not done: ${unsafe} Nothing was changed.`);
  else {
    const off = switchRefusal(e, 'high', await d.switches());
    if (off) outcome = no(403, target, `${off} Nothing was changed.`);
    else {
      try {
        const needs = typedSecretRefusal(e.secret, e.secret ? typed : undefined);
        outcome = needs ? no(400, target, `${needs} Nothing was changed.`) : await runChange(d, e, row.id, p, target, typed);
      } catch (err) {
        console.error('AI Connector approved change failed', e.id, err);
        outcome = no(500, target, 'Something went wrong on the ERP side; it is not known whether it was done. Check the record before trying again.');
      }
    }
  }
  await d.audit({ action: 'ai_connector.approved', entityTable: e?.path.split('/')[2] ?? 'mcp_pending_actions', entityId: p?.entityId ?? '-', before: null, after: { confirmationId: row.id, actionId: e?.id ?? null, label: p?.label ?? '', result: outcome.ok ? 'done' : str(outcome.message) } });
  await d.finishPending(row.id, outcome.ok ? 'done' : 'failed', outcome.ok ? str(outcome.body?.message) : str(outcome.message));
  return outcome;
}

export async function rejectChange(d: ApprovalDeps, id: string): Promise<ChangeOutcome> {
  const target = `reject ${id.slice(0, 40)}`;
  if (!(await d.reject(id))) return no(404, target, NOT_WAITING);
  await d.audit({ action: 'ai_connector.rejected', entityTable: 'mcp_pending_actions', entityId: id, before: null, after: { confirmationId: id, result: 'rejected in the ERP' } });
  return { ok: true, status: 200, target, body: { done: false, message: 'Rejected. Nothing was changed.' } };
}

async function runChange(d: Pick<ChangeDeps, 'read' | 'write' | 'audit' | 'preview'>, e: CatalogEntry, cid: string, p: ChangePayload, target: string, typed?: string): Promise<ChangeOutcome> {
  // Stale: the record changed since the proposal (or is gone) -> refused, nothing written.
  if (p.readPath && p.watch && e.removal?.set) {
    const now = await d.read(p.readPath, Object.keys(p.readQuery).length ? p.readQuery : undefined);
    const rows = now.ok ? setRows(now.value, e.removal.set) : null;
    if (!rows) return no(409, target, 'Not done: the list this would replace is gone or no longer visible to you since this was proposed. Nothing was changed.');
    if ((await setHash(rows, e.removal.set)) !== p.watch[WHOLE]) return no(409, target, 'Not done: the list changed since this was proposed (someone else edited it). Nothing was changed. Propose it again to see the current values.');
  } else if (p.readPath && p.watch) {
    const now = await readRecord(d, { path: p.readPath, query: p.readQuery, pickId: p.pickId, row: p.row });
    if (!now.ok || !now.rec) return no(409, target, 'Not done: the record is gone or no longer visible to you since this was proposed. Nothing was changed.');
    // A removal reads its row again and refuses if it is no longer there to take away (owner, 22 Dec 2026).
    const gone = removalGoneRefusal(e.removal, now.rec);
    if (gone) return no(409, target, gone);
    const keys = Object.keys(p.watch).filter(k => k !== WHOLE);
    const fresh = watchOf(now.rec, keys);
    const wholeMoved = WHOLE in p.watch && (await recordHash(now.rec)) !== p.watch[WHOLE];
    if (wholeMoved || keys.some(k => JSON.stringify(fresh[k]) !== JSON.stringify(p.watch![k]))) {
      return no(409, target, 'Not done: the record changed since this was proposed (someone else edited it). Nothing was changed. Propose it again to see the current values.');
    }
  }
  if (p.records) {
    const now = await readRecords(d.read, e.id, p.body);
    if (!now?.ok || (await recordHash(now.seen)) !== p.records.hash) return no(409, target, 'Not done: one of these records changed since this was proposed (its owner, state or amount), or can no longer be read. Nothing was changed. Propose it again to see the current values.');
  }
  // The typed password, PIN or code fills the route's own key for this one write and goes nowhere else.
  const sendBody = e.secret && typed !== undefined ? withTypedSecret(p.body, e.secret, typed) : p.body;
  let res: { status: number; body: unknown };
  if (p.planKey) {
    // The card listed the records: the one real call is kept only when it changes exactly those (mcpPreview.ts).
    if (!d.preview) return no(409, target, 'Not done: what it would change could not be checked again. Nothing was changed. Propose it again.');
    const r = await d.preview({ entryId: e.id, method: p.method, path: p.path, body: sendBody }, p.planKey);
    if (!r.ok) return no(r.status === 403 ? 403 : 409, target, r.status === 403 ? `Not done: the ERP refused it for your account (${r.message}).` : `Not done: ${r.message} Nothing was changed.`);
    if (!r.committed) return no(409, target, 'Not done: it would no longer change the same records as when it was proposed (something changed since). Nothing was changed. Propose it again to see the current list.');
    res = { status: r.status, body: r.answer };
  } else res = await d.write(cid, { entryId: e.id, method: p.method, path: p.path, body: sendBody });
  if (res.status < 200 || res.status >= 300) {
    const why = errorText(res.body, res.status);
    // A server error after the change was sent is never "not done" (drill, 25 Dec 2026): part of it may be saved.
    if (res.status >= 500) return no(res.status, target, `${UNKNOWN} (${why})`);
    return no(res.status, target, res.status === 403 ? `Not done: the ERP refused it for your account (${why}).` : `Not done: ${why.replace(/\.$/, '')}.`);
  }
  const real = outcomeOf(e.id, res.body, p.body);
  // After: read again (not for a delete), else what the route answered.
  let after: unknown;
  const keys = isObj(p.body) ? Object.keys(p.body) : [];
  if (e.method === 'DELETE') after = 'deleted';
  else if (e.removal && p.removal) after = 'removed';
  else if (p.readPath && (p.pickId !== null || p.watch)) {
    const r = await readRecord(d, { path: p.readPath, query: p.readQuery, pickId: p.pickId, row: p.row });
    after = r.ok && r.rec ? Object.fromEntries((keys.length ? keys : Object.keys(watchOf(r.rec, []))).map(k => [k, fieldOf(r.rec!, k) ?? null])) : p.body;
  } else after = p.body ?? null;
  await d.audit({
    action: `ai_connector.${e.id}`,
    entityTable: e.path.split('/')[2] ?? e.module,
    entityId: p.entityId ?? (createdId(res.body) || '-'),
    before: p.before ?? (e.method === 'POST' && !p.readPath ? 'none' : null),
    after: { ...(isObj(after) ? after : { result: after }), ...(real.state === 'done' ? {} : { outcome: real.state, detail: real.detail }), confirmationId: cid, actionId: e.id, tier: p.tier, via: 'ai_connector' },
  });
  if (real.state === 'nothing') return no(422, target, cut(`Nothing was done: ${real.detail}.`, 380));
  const message = real.state === 'partly' ? `Partly done: ${e.summary} (${p.label}): ${real.detail}.` : `Done: ${e.summary} (${p.label}).`;
  // A route whose own answer can carry a PIN, a reset link or a code tells the AI app its status and the record's id only.
  const result = e.replySecret
    ? { status: res.status, id: createdId(res.body) || p.entityId || null, note: 'The reply can carry a code, PIN or link, so only its status and the record id are shown.' }
    : res.body;
  return { ok: true, status: 200, target: `done ${e.id}: ${cut(p.label, 80)}`, body: { done: true, ...(real.state === 'partly' ? { partly: true } : {}), message, before: p.before ?? 'none', after, result } };
}

/* ---------- the named wrappers: the common writes, each a thin call into propose_change ---------- */

type Prop = { type: string; description: string; enum?: readonly string[]; items?: Obj };
export interface NamedWrapper {
  name: string; entry: string; title: string; description: string;
  /** The tool's own arguments: `target` names the :param each fills; the rest become changes under their own key. */
  args: Record<string, Prop & { target?: string; key?: string; query?: boolean }>;
  required: string[];
  /** It sends something outside the company (a guest, a channel). */
  external?: boolean;
}

const S = (description: string, extra: Partial<Prop> = {}): Prop => ({ type: 'string', description, ...extra });
export const NAMED: readonly NamedWrapper[] = [
  {
    name: 'propose_reservation_status', entry: 'reservation_status', title: 'Propose a reservation status change (needs confirmation)',
    description: 'Check a guest in or out, mark a no-show, cancel, or reinstate a reservation. Checking out, cancelling, a no-show, and reinstating a cancelled or no-show reservation are high risk: never done from the chat, the person approves them in the ERP.',
    args: { reservation_id: { ...S('The reservation id (from search or fetch).'), target: 'id' }, state: { ...S('The new status, as the ERP names it (checked_in, checked_out, cancelled, no_show, confirmed).') }, reason: S('Why (required by the ERP for a cancellation).') },
    required: ['reservation_id', 'state'],
  },
  {
    name: 'propose_reservation_details', entry: 'reservation_details', title: 'Propose a reservation detail change (needs confirmation)',
    description: 'Change a reservation\'s check-in time, staff notes (the whole text) or self check-in.',
    args: { reservation_id: { ...S('The reservation id.'), target: 'id' }, checkInTime: S('HH:MM, Malaysia time.'), checkOutTime: S('HH:MM, Malaysia time. Free of charge; for a late checkout the guest pays for use propose_change with reservations_late_checkout_create.'), staffNotes: S('The internal staff notes, whole text (propose_note adds one line instead).'), selfCheckIn: { type: 'boolean', description: 'Self check-in on or off.' } },
    required: ['reservation_id'],
  },
  {
    name: 'propose_guest_update', entry: 'guests_update', title: 'Propose a guest profile change (needs confirmation)',
    description: 'Change a guest\'s name, email, phone, language, country or notes.',
    args: { guest_id: { ...S('The guest id.'), target: 'id' }, fullName: S('Full name.'), email: S('Email.'), phone: S('Phone, with country code.'), language: S('Language code.'), notes: S('Notes about the guest.') },
    required: ['guest_id'],
  },
  {
    name: 'propose_cleaning_assign', entry: 'housekeeping_tasks_assign', title: 'Propose assigning a cleaning job (needs confirmation)',
    description: 'Put cleaners on a cleaning job (the first is the main one); an empty list takes everyone off. mode add keeps whoever is on it.',
    args: { task_id: { ...S('The cleaning job id (housekeeping_today, search).'), target: 'id' }, cleanerIds: { type: 'array', description: 'Roster cleaner ids, in order.', items: { type: 'string' } }, mode: S('replace (default) or add.', { enum: ['replace', 'add'] }), force: { type: 'boolean', description: 'Assign even when a cleaner has another job at that time.' } },
    required: ['task_id', 'cleanerIds'],
  },
  {
    name: 'propose_cleaning_reschedule', entry: 'cleaning_job_update', title: 'Propose moving a cleaning job (needs confirmation)',
    description: 'Move a cleaning job to another time or day.',
    args: { task_id: { ...S('The cleaning job id.'), target: 'id' }, day: S('YYYY-MM-DD, to move it to another day.'), scheduledFor: S('Start, HH:MM Malaysia time (give the end too).'), dueAt: S('End, HH:MM Malaysia time (give the start too).') },
    required: ['task_id'],
  },
  {
    name: 'propose_cleaning_update', entry: 'cleaning_job_update', title: 'Propose a cleaning job change (needs confirmation)',
    // vocab-ok: turnover, deep_clean and light_clean are the ERP's own cleaning job type codes
    description: 'Change a cleaning job\'s title, type (turnover, deep_clean, light_clean) or notes for the cleaner (whole text).',
    // vocab-ok: turnover, deep_clean and light_clean are the ERP's own cleaning job type codes
    args: { task_id: { ...S('The cleaning job id.'), target: 'id' }, title: S('Title.'), kind: S('turnover, deep_clean or light_clean.', { enum: ['turnover', 'deep_clean', 'light_clean'] }), instructions: S('Notes for the cleaner, whole text.') },
    required: ['task_id'],
  },
  {
    name: 'propose_cleaning_complete', entry: 'tasks_complete', title: 'Propose marking a cleaning job done (needs confirmation)',
    description: 'Mark a cleaning job done (the unit becomes Ready; a job that needs proof photos is refused without them).',
    args: { task_id: { ...S('The cleaning job id.'), target: 'id' }, note: S('A note.') },
    required: ['task_id'],
  },
  {
    name: 'propose_cleaning_job', entry: 'housekeeping_tasks_create', title: 'Propose a new cleaning job (needs confirmation)',
    description: 'Add a cleaning job for a unit on a day.',
    // vocab-ok: turnover, deep_clean and light_clean are the ERP's own cleaning job type codes
    args: { unitId: S('The unit id.'), date: S('YYYY-MM-DD.'), kind: S('turnover, deep_clean or light_clean.', { enum: ['turnover', 'deep_clean', 'light_clean'] }), scheduledFor: S('Start, HH:MM.'), dueAt: S('End, HH:MM.'), title: S('Title.'), instructions: S('Notes for the cleaner.') },
    required: ['unitId', 'date', 'kind'],
  },
  {
    name: 'propose_maintenance_update', entry: 'maintenance_job_update', title: 'Propose a repair job change (needs confirmation)',
    description: 'Change a repair job: technician (assigneeName), urgency, due date, title or description, or reopen a finished one (state reopened). Reopening is high risk: the person approves it in the ERP. When the work is done, use propose_change with maintenance_issues_end, or maintenance_issues_complete with the final amount.',
    args: { issue_id: { ...S('The repair job id.'), target: 'id' }, state: S('reopened: puts a finished job back to work.', { enum: ['reopened'] }), assigneeName: S('Technician or contractor name.'), urgency: S('normal or urgent.', { enum: ['normal', 'urgent'] }), dueOn: S('YYYY-MM-DD.'), title: S('Title.'), detail: S('Description.') },
    required: ['issue_id'],
  },
  {
    name: 'propose_maintenance_job', entry: 'maintenance_issues_create', title: 'Propose a new repair job (needs confirmation)',
    description: 'Report a repair job for a unit.',
    args: { unitId: S('The unit id.'), title: S('What is wrong.'), detail: S('More detail.'), urgency: S('normal or urgent.', { enum: ['normal', 'urgent'] }), dueOn: S('YYYY-MM-DD.') },
    required: ['unitId', 'title'],
  },
  {
    name: 'propose_maintenance_visit', entry: 'maintenance_issues_windows_create', title: 'Propose a repair visit time (needs confirmation)',
    description: 'Add a time the technician may enter the unit.',
    args: { issue_id: { ...S('The repair job id.'), target: 'id' }, startsAt: S('Start, e.g. 2026-12-14T14:00 (Malaysia).'), endsAt: S('End.'), note: S('A note.') },
    required: ['issue_id', 'startsAt', 'endsAt'],
  },
  {
    name: 'propose_leave_decision', entry: 'leaves_decide', title: 'Propose approving or rejecting leave (needs confirmation)',
    description: 'Approve or reject a pending leave request (a rejection needs a note).',
    args: { leave_id: { ...S('The leave request id.'), target: 'id' }, decision: S('approve or reject.', { enum: ['approve', 'reject'] }), note: S('Why (required to reject).') },
    required: ['leave_id', 'decision'],
  },
  {
    name: 'propose_guest_message', entry: 'messages_create', title: 'Propose a message to a guest (approved by the person in the ERP)',
    description: 'Send a message to a guest (it leaves the company: high risk). Name the conversation by reservationId or threadId.',
    args: { reservationId: S('The reservation id.'), threadId: S('An existing thread id.'), body: S('The message, plain text.') },
    required: ['body'], external: true,
  },
  {
    name: 'propose_review_reply', entry: 'reviews_reply', title: 'Propose a public reply to a guest review (approved by the person in the ERP)',
    description: 'Reply to a guest review; it is posted on the channel (Airbnb, Booking.com) too: high risk.',
    args: { review_id: { ...S('The review id.'), target: 'id' }, body: S('The reply.') },
    required: ['review_id', 'body'], external: true,
  },
];
export const NAMED_NAMES: readonly string[] = NAMED.map(w => w.name);

/** A named wrapper's arguments as propose_change's: target from the :param arguments, changes from the rest. */
export function namedToChange(w: NamedWrapper, args: Obj): Obj {
  const target: Obj = {};
  const changes: Obj = {};
  for (const [k, a] of Object.entries(w.args)) {
    if (args[k] === undefined) continue;
    if (a.target) target[a.target] = args[k];
    else changes[a.key ?? k] = args[k];
  }
  return { action_id: w.entry, target, changes };
}

/* ---------- tool definitions ---------- */

const PROPOSE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

/**
 * How many of the proposable actions take a record away, counted from the catalog itself and never written by hand
 * (24 Dec 2026: this tool's own description said "Nothing is ever deleted, removed, hidden or archived through the AI
 * Connector" while the catalog offered 38 removals, so an AI reading it would not have warned the person that
 * approving owners_delete destroys an owner. The sentence is the one place an AI trusts most, so the number it states
 * is read off CATALOG on every load; src/lib/mcpCatalog.test.mjs fails if the two ever part company).
 */
export const REMOVAL_ACTION_COUNT = CATALOG.filter(e => e.tier !== 'excluded' && e.method === 'DELETE').length;
export const REMOVAL_DESC = `${REMOVAL_ACTION_COUNT} of them take a record away (every one high-risk, and the row's own field values are read and shown on the approval card before anything happens); nothing else is ever deleted, removed, hidden or archived through the AI Connector.`;
const CONFIRM_DESC = 'Returns a summary (each field before -> after) and a confirmationId; changes NOTHING until the person says yes and you call confirm_action. Your own ERP permissions and company apply. Only when management switched it on.';

export const CHANGE_TOOLS = [
  {
    name: 'list_write_actions', title: 'List the ERP actions an AI app may propose',
    description: `Every write in the ERP the AI Connector can propose (one action per screen action), with its tier (high = cancel, void, money, access, sending outside: after the yes in the chat the person also clicks Approve in The Conts ERP), its fields and the values some of them take (allowedValues), and which modules management switched on. ${REMOVAL_DESC} Optional module filter.`,
    inputSchema: { type: 'object', properties: { module: { type: 'string', enum: WRITE_MODULES } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'propose_change', title: 'Propose any ERP change (needs confirmation)',
    description: `Prepare one change from list_write_actions: action_id, target (the record: {id} or each :name in the action's path), changes (its fields; money is whole sen, RM 120 = 12000), query (only where the action lists query keys). ${CONFIRM_DESC}`,
    inputSchema: {
      type: 'object',
      properties: {
        action_id: { type: 'string', description: 'An id from list_write_actions.' },
        target: { description: 'The record: an id, or an object with each :name of the path.', anyOf: [{ type: 'string' }, { type: 'object' }] },
        changes: { description: 'The fields to set (an object; a list where the action takes a list).', anyOf: [{ type: 'object' }, { type: 'array' }] },
        query: { type: 'object', description: 'Query keys, only where the action lists them.' },
      },
      required: ['action_id'], additionalProperties: false,
    },
    annotations: PROPOSE,
  },
  ...NAMED.map(w => ({
    name: w.name, title: w.title,
    description: `${w.description} ${CONFIRM_DESC}`,
    inputSchema: {
      type: 'object',
      properties: Object.fromEntries(Object.entries(w.args).map(([k, a]) => [k, { type: a.type, description: a.description, ...(a.enum ? { enum: a.enum } : {}), ...(a.items ? { items: a.items } : {}) }])),
      required: w.required, additionalProperties: false,
    },
    annotations: { ...PROPOSE, openWorldHint: !!w.external },
  })),
];
export const CHANGE_TOOL_NAMES: readonly string[] = CHANGE_TOOLS.map(t => t.name);

/** list_write_actions / propose_change / a named wrapper; null for any other tool. */
export async function runChangeTool(d: ChangeDeps, name: string, args: Obj): Promise<ChangeOutcome | null> {
  if (name === 'list_write_actions') return listWriteActions(d, args);
  if (name === 'propose_change') return proposeChange(d, args);
  const w = NAMED.find(x => x.name === name);
  if (!w) return null;
  for (const r of w.required) if (args[r] === undefined || args[r] === '') return no(400, name, `Give ${r}.`);
  return proposeChange(d, namedToChange(w, args));
}
