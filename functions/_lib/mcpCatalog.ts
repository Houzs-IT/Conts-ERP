/**
 * The AI Connector's write catalog, the rules (owner, 13 Dec 2026: every write usable through the connector, as the
 * signed-in person, with exactly their permissions and company scope). The entries themselves are in
 * mcpCatalogData.ts, one per POST / PUT / PATCH / DELETE route; src/lib/mcpCatalog.test.mjs keeps the two in step
 * with the functions/api file tree.
 *
 *   open        "Open everything" (owner, 22 Dec 2026): mcpOpenActions.ts names the routes that are open - removals,
 *               accounts and access, messages, job sign-off, money and the imports - each forced to high tier, each
 *               still checked against the person's own ERP permissions. A removal is offered only where a page reads
 *               its row back, so the card can show what goes (mcpRemoval.ts), and a password, PIN or door code is
 *               typed by the person on that card, never sent by the AI (mcpTypedSecret.ts).
 *   red line    MUST_NEVER_OPEN (mcpOpenActions.ts): sign-ins, two-step codes, the person's own password and PIN,
 *               device pairing and provider OAuth, signing in as someone else, public / portal / machine addresses,
 *               the ERP's own AI, the connector's own switches and approvals, and revealing an identity number. No
 *               rule, override or switch lifts it (applyWriteRules at load; connectorDecision and connectorLandingOk
 *               again on every request).
 *   no delete   What is NOT opened still follows the 15 Dec 2026 rule: every HTTP DELETE, any route whose address says
 *               delete / remove / destroy / purge / trash / hide / archive, and any route whose handler deletes rows
 *               (mcpDeleteScanData.ts) beyond what mcpWriteOverrides.ts allows with a reason.
 *   tiers       normal: one confirm_action. high (cancels, voids, money, sending outside the company): never
 *               done from the chat (security review round 2, 14 Dec 2026). confirm_action only sends it for approval;
 *               the person who proposed it approves or rejects it in the ERP itself (System > AI Connector, "AI
 *               actions waiting for your approval"), signed in as themselves, within 24 hours. No code or phrase ever
 *               reaches the AI app. excluded: never (sign-in, OAuth, webhooks, cron, the connector itself, demo, file
 *               uploads, user accounts, access, security and approval settings, invites, reset links, bank accounts),
 *               with the reason.
 *   switches    all off until management turns them on (System > AI Connector): one per module (settings
 *               mcp.write.<module>), plus mcp.write.high for every high-tier action (it needs both), and the existing
 *               main switch "Allow AI actions" over all of them, as the named actions have always had.
 *   the fence   the session middleware lets a connector write through only for the ONE entry confirm_action's permit
 *               names: its method, the exact address, the body keys and query keys the entry lists
 *               (mcpActions.ts connectorDecision). The route then runs its own permission and company checks as
 *               the person, as from their browser.
 *   limits      no daily ceiling on confirmed actions (owner 25 Dec 2026). Only the per-minute and per-day LOOKUP
 *               guard in mcpMore.ts, which is the runaway-loop guard.
 *
 * Pure: unit-tested in src/lib/mcpCatalog.test.mjs.
 */
import { CATALOG as RAW_CATALOG } from './mcpCatalogData';
import { DELETE_SCAN } from './mcpDeleteScanData';
import { WRITE_OVERRIDES, type OwnLines } from './mcpWriteOverrides';
import { ANY_FIELDS_REASON, NO_RECORD_PAGE_REASON, UNCARDED_DELETE_REASON, isAccountRule, mustNeverOpen, neverFields, openRuleFor, type RemovalRule, type SecretRule } from './mcpOpenActions';
import { classifyPath, pathIsCanonical } from './mcpAccess';
import { fieldLabel } from './mcpWords';

export type Tier = 'normal' | 'high' | 'excluded';
export type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export const WRITE_MODULES = ['reservations', 'cleaning', 'maintenance', 'units', 'owners', 'finance', 'hr', 'growth', 'supply_chain', 'meetings', 'system'] as const;
export type WriteModule = typeof WRITE_MODULES[number];
export const isWriteModule = (v: unknown): v is WriteModule => (WRITE_MODULES as readonly unknown[]).includes(v);

/** The switch labels on System > AI Connector, in the ERP's own words. */
export const MODULE_LABELS: Record<WriteModule, string> = {
  reservations: 'Reservations and guests',
  cleaning: 'Cleaning',
  maintenance: 'Maintenance and service prices',
  units: 'Units and buildings',
  owners: 'Owners and contracts',
  finance: 'Finance (expenses, statements, payouts)',
  hr: 'HR (attendance, leave, payroll)',
  growth: 'Pricing, reviews and guest messages',
  supply_chain: 'Supply chain lists',
  meetings: 'Meetings',
  system: 'Users, settings and integrations',
};

export interface CatalogEntry {
  readonly id: string;
  readonly method: WriteMethod;
  readonly path: string;
  readonly module: WriteModule;
  readonly tier: Tier;
  readonly summary: string;
  readonly need: readonly string[];
  readonly body: readonly string[] | 'any' | 'list';
  readonly query?: readonly string[];
  readonly highWhen?: Readonly<Record<string, readonly unknown[] | 'any'>>;
  readonly read?: string | null;
  /** Which row of a list read is the record, where it is not "the row whose id is the address's last :name" (drill, 25
   *  Dec 2026: leave, penalties, banks and others were always "not found"). list: the list's key in the answer; param:
   *  the :name that identifies the row (an :action never does); match: the row's own field it equals, dots going down; body: the
   *  field of the changes that holds the reference, for a route with none in its address. */
  readonly row?: { readonly list?: string; readonly param?: string; readonly match?: string; readonly body?: string };
  /** The only values the route takes for a field, so the AI is told them and a wrong one is refused before it is proposed. */
  readonly values?: Readonly<Record<string, readonly string[]>>;
  readonly internal?: readonly string[];
  readonly reason?: string;
  /** Body keys that carry addresses something is sent or invited to: any address outside the company makes the
   *  proposal high (the Connect rule; outsideAddresses below). */
  readonly recipients?: readonly string[];
  /** A POST that adds a new record (nothing to read before it: the card shows every field it will have). It must not
   *  change any existing record (re-review of 76c24ac4); one that does is excluded or loses the field that does it. */
  readonly create?: boolean;
  /** Fields of the STORED record (the read before) whose addresses the route notifies on any change (a meeting's guests
   *  are emailed on a time, room or link change): any outside address there, or the field missing from the read, makes
   *  the proposal high (re-review of 76c24ac4). */
  readonly storedRecipients?: readonly string[];
  /** The proposal is high when the STORED record's field has one of these values (reinstating a cancelled or no-show
   *  reservation). */
  readonly highWhenBefore?: Readonly<Record<string, readonly unknown[]>>;
  /** Set by applyWriteRules from mcpWriteOverrides.ts: the record's own lines a whole-record edit rewrites (a proposal
   *  may never leave fewer than the record has now). */
  readonly ownLines?: readonly OwnLines[];
  /** Set by applyWriteRules from mcpOpenActions.ts: the owner opened this route (22 Dec 2026). It is always high: never
   *  done from the chat, only after the person's own Approve in the ERP. */
  readonly open?: true;
  /** Why this route was opened (owner, 22 Dec 2026): for the catalog listing and the docs. */
  readonly why?: string;
  /** An open route that takes something away: its row is read and shown before anything happens (mcpRemoval.ts). */
  readonly removal?: RemovalRule;
  /** An open route that sets a password, PIN or door code: the person types it on the approval card (mcpTypedSecret.ts). */
  readonly secret?: SecretRule;
  /** An open route whose own answer can carry a PIN, link or code: the AI app gets the status and the id only. */
  readonly replySecret?: true;
  /** An open route with no single record to read before it (a run, an import, a new list): the card shows exactly what
   *  will be sent, and nothing else. */
  readonly showsSentOnly?: true;
  /** Set by applyWriteRules from PREVIEWED: the card also lists every record the action changes, worked out by a dry
   *  run of its own route that is rolled back (mcpPreview.ts). */
  readonly preview?: true;
}

/** Opened actions with nothing to read before them whose handler works out what it writes: each is tried first in a
 *  dry run, so the card shows the records and not only what was sent. This opens nothing: the flag only reaches an
 *  entry that is open already. Where a dry run cannot be done, the card says so and shows what is sent, as before. */
export const PREVIEWED: ReadonlySet<string> = new Set([
  'housekeeping_plan', 'housekeeping_price_raise', 'housekeeping_prices_set', 'housekeeping_unit_prices_set',
  'airbnb_recon_income_types_create', 'expenses_create', 'expenses_clean_charges', 'finance_payables_create',
  'finance_unit_pnl_limits_set', 'owner_close_lock', 'payouts_create', 'statements_finalise',
  'payroll_generate', 'operations_service_prices_create', 'contracts_create', 'blocks', 'reservations_create',
  'reservations_mark_paid_out', 'payment_vouchers_create', 'purchase_invoices_create',
]);

/* ---------- removals, accounts, messages, sign-off, money and imports: opened route by route (owner, 22 Dec 2026) ----------
 * Everything not opened in mcpOpenActions.ts keeps the 15 Dec 2026 rule below: it is never offered. */

/** Words in an address (or an action value) that mean taking something away. "cancel", "void", "reverse" and
 *  "deactivate" are not deletes: they keep the record. Keep in step with engine/backend/src/conts/mcp/write/classify.ts. */
export const DELETE_WORD = /^(delete|deletes|deleted|remove|removes|removed|removal|destroy|purge|trash|trashed|hide|hidden|archive|archived|erase|wipe|discard|prune|cleanup|scrap|drop|merge|dedupe|dedup|revoke)$/i;
export const NO_DELETE_REASON = 'Delete, remove, hide or archive: the AI Connector never deletes anything (owner rule, 15 Dec 2026). No switch or setting turns it on. Do it in the ERP.';
export const NO_READABLE_ROW_REASON = 'It takes something away, and no page shows the AI which row would go, so it could not be read and put in front of you before it ran. Do it in the ERP.';
export const ROWS_DELETE_REASON = 'It deletes rows (DELETE FROM or a soft delete, in the handler or a helper it calls): the AI Connector never deletes anything (owner rule, 15 Dec 2026). Do it in the ERP.';

/** An address segment's words: split at "-", "_", "." and camelCase, ALLCAPS runs too (bulkDelete, bulkDELETE,
 *  DELETEAll -> bulk, delete / delete, all). */
const segWords = (seg: string): string[] => seg
  .replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
  .split(/[-_.\s]+/).filter(Boolean);
/** The roots of a delete inside a run-together word or another form of it ("deleteall", "bulkremove", "softdelete",
 *  "deletion", "archival", "unitdelete", "undoremove"). */
const DELETE_ROOT = /(delet|remov|destroy|destruct|purg|trash|archiv|erase|erasure|wipe|discard)/i;
/** The way back, not a delete: only these exact words (a known list, not "starts with un", so "unitdelete" and
 *  "undoremove" are still deletes; review of the #1765 follow-up, 15 Dec 2026). */
const UNDO_WORD = /^(unarchive|unarchived|unhide|unhidden|undelete|undeleted|undo|unremove|unremoved)$/i;
const saysDeleteWord = (w: string): boolean => DELETE_WORD.test(w) || (!UNDO_WORD.test(w) && DELETE_ROOT.test(w));
const pathWords = (p: string) => p.split('?')[0].split('/').filter(s => s && !s.startsWith(':')).flatMap(segWords);
/** Whether a write is a delete by its method or its address: every HTTP DELETE, and any route whose path says delete,
 *  remove, destroy, purge, trash, hide, archive (DELETE_WORD, or a delete root inside a run-together word). Never
 *  offered, whatever the catalog or an override says. */
export function isDeleteRoute(method: string, path: string): boolean {
  return method.toUpperCase() === 'DELETE' || pathWords(path).some(saysDeleteWord);
}
/** Words that make a body key name the action a route takes, alone or as a word of the key ({ action: 'delete' },
 *  { mode: 'remove' }, { status: 'archived' }, { statusCode: 'deleted' }, { actionKind: 'purge' }). */
const ACTION_WORD = /^(action|actions|op|ops|operation|operations|intent|do|verb|mode|type|kind|command|cmd|method|status|state)$/i;
const ACTION_KEY = { test: (k: string): boolean => segWords(k).some(w => ACTION_WORD.test(w)) };
/** Whether a word list (a string value) names a delete: "delete", "deleteAll", "DELETEALL", "remove-line", "ARCHIVE". */
const saysDelete = (v: string): boolean => segWords(v).some(saysDeleteWord);
/** A flag that turns a delete on: true, 1, "true", "yes", "y", "on". */
const FLAG_ON = (v: unknown): boolean => v === true || v === 1 || (typeof v === 'string' && /^(true|yes|y|on|1)$/i.test(v.trim()));
/** A soft-delete stamp set to something ({ deleted_at: '2026-12-15' }, { archivedAt: 'now' }). */
const STAMP_KEY = /^(deleted|archived|trashed|hidden|removed)_?at$/i;
/** Whether a write's body asks for a delete, at any depth (nested objects and arrays), case-insensitive: an action key
 *  whose value says delete ({ op: 'deleteAll' }), or a delete-word key set to true ({ delete: true }, { remove: 1 }). */
export function isDeleteAction(body: unknown, depth = 0): boolean {
  // Too deep to read through is refused, never let through (review of #1765).
  if (depth > 8) return true;
  if (!body || typeof body !== 'object') return false;
  if (Array.isArray(body)) return body.some(x => isDeleteAction(x, depth + 1));
  for (const [k, v] of Object.entries(body as Record<string, unknown>)) {
    if (ACTION_KEY.test(k) && typeof v === 'string' && saysDelete(v)) return true;
    if (ACTION_KEY.test(k) && Array.isArray(v) && v.some(x => typeof x === 'string' && saysDelete(x))) return true;
    if (saysDelete(k) && FLAG_ON(v)) return true;
    if (STAMP_KEY.test(k) && v !== null && v !== undefined && v !== false && v !== '') return true;
    if (v && typeof v === 'object' && isDeleteAction(v, depth + 1)) return true;
  }
  return false;
}

/** Writes passed on to another system (functions/api/meetings/[[path]].ts relays to the Houzs IT Hub): the delete scan
 *  cannot see what runs there (a shorter attendee list or an earlier repeatUntil can delete occurrences), so none is
 *  offered (review of #1765, 15 Dec 2026). */
//
// Other relays, reviewed (15 Dec 2026): POST /api/it-support/tickets/:code/confirm stays offered. It sends no body, only
// the person's own request code, to one fixed IT Hub action that marks that request solved (it is closed and kept,
// the person's confirmation that IT's fix worked), so nothing the AI chooses reaches the hub. The other it-support
// writes (open a request, reply) are excluded anyway (multipart with files).
export const RELAYED_WRITE = /^\/api\/meetings\//;
export const RELAYED_REASON = 'Passed on to the Meetings hub, where what it deletes cannot be checked: the AI Connector never deletes anything (owner rule, 15 Dec 2026). Do it in the ERP.';
export const isRelayedWrite = (method: string, path: string): boolean => method.toUpperCase() !== 'GET' && RELAYED_WRITE.test(path.split('?')[0]);

/** Whether a route deletes rows (mcpDeleteScanData.ts) beyond what its override allows, with the reason. */
export function deletesRowsUnallowed(method: string, path: string): boolean {
  const key = `${method.toUpperCase()} ${path}`;
  const scan = DELETE_SCAN[key];
  if (!scan) return false;
  const allow = WRITE_OVERRIDES[key]?.allowDelete;
  if (!allow || !allow.reason?.trim() || !['own lines', 'internal recompute'].includes(allow.why)) return true;
  if (scan.soft && !allow.soft) return true;
  return scan.tables.some(t => !allow.tables.includes(t));
}

/**
 * The rule applied to every catalog entry as it is loaded, after mcpCatalogData.ts:
 *
 *   1. the red line first (mcpOpenActions.ts MUST_NEVER_OPEN): excluded, with its reason, whatever anything else says;
 *   2. a route the owner opened (OPEN_RULES, 22 Dec 2026): always HIGH, never done from the chat, carrying its removal
 *      card, its typed secret and its "shows what is sent" flag. This is the only thing that lifts the 15 Dec rule;
 *   3. otherwise the 15 Dec 2026 rule stands: a delete, a relayed write or a handler that deletes rows beyond its
 *      override is excluded (never), with the reason, and no named tool may use it inside its own step (`internal`
 *      dropped).
 */
export function applyWriteRules(raw: CatalogEntry): CatalogEntry {
  const shut = neverFields(raw.method, raw.path);
  const e: CatalogEntry = shut.length && Array.isArray(raw.body) ? { ...raw, body: raw.body.filter(k => !shut.includes(k)) } : raw;
  const { internal: _internal, ...rest } = e;
  const key = `${e.method} ${e.path}`;
  const never = mustNeverOpen(e.path);
  if (never) return { ...rest, tier: 'excluded', reason: never };
  const allow = DELETE_SCAN[key] ? WRITE_OVERRIDES[key]?.allowDelete : undefined;
  const rule = openRuleFor(e.method, e.path);
  if (rule) {
    const { reason: _reason, ...open } = e;
    // A removal with nothing to read is never offered, whatever this file says: the row it would take away could not be
    // put in front of the person first (owner, 22 Dec 2026). mcpOpenActions.ts names them all.
    if (rule.removal && !e.read) return { ...rest, tier: 'excluded', reason: NO_READABLE_ROW_REASON };
    // An account, its access, its password or its PIN, on ONE named record, with no page to read it first: shut, and
    // the before-read check is never stood aside to open it (owner, 23 Dec 2026).
    if (isAccountRule(rule) && e.path.includes(':') && !e.read) return { ...rest, tier: 'excluded', reason: NO_RECORD_PAGE_REASON };
    // Its field list is "any", so nothing could say what the card would change and the fence would admit every key
    // there is: shut, whatever this file or OPEN_RULES says (24 Dec 2026). An open rule never stands in for a body
    // list nobody has narrowed; writing the fields out one by one is what reopens the route. Where the entry already
    // carries its own written reason, that reason is the one you are shown: it is the more exact of the two.
    if (e.body === 'any') return { ...rest, tier: 'excluded', reason: e.reason ?? ANY_FIELDS_REASON };
    // Its handler deletes rows, it carries no removal card, and mcpWriteOverrides.ts does not vet those tables: shut
    // (owner, 23 Dec 2026). Nothing on the card would say what disappears, so nobody could approve it with their eyes
    // open. Giving it a card, or an override, opens it again; weakening either is not the way.
    if (!rule.removal && deletesRowsUnallowed(e.method, e.path)) return { ...rest, tier: 'excluded', reason: UNCARDED_DELETE_REASON };
    // An opened route with no single record to read before it shows exactly what will be sent, and nothing else.
    const nothingToRead = !(e.path.includes(':') ? !!e.read : !!(e.create || e.read));
    return {
      ...open, tier: 'high', open: true, why: rule.why,
      ...(nothingToRead && !rule.removal ? { showsSentOnly: true as const } : {}),
      ...(nothingToRead && !rule.removal && PREVIEWED.has(e.id) ? { preview: true as const } : {}),
      ...(rule.removal ? { removal: rule.removal } : {}),
      ...(rule.secret ? { secret: rule.secret } : {}),
      ...(rule.replySecret ? { replySecret: rule.replySecret } : {}),
      // "Shows what is sent, and nothing else" is for a route with nothing to read. Where a page DOES read the record,
      // that page is used, whatever the rule says (second recheck, 23 Dec 2026: an account route carried a read and
      // then threw it away, so its card named the account by its id alone).
      ...(rule.showsSentOnly && nothingToRead ? { showsSentOnly: rule.showsSentOnly } : {}),
      ...(allow?.ownLines?.length ? { ownLines: allow.ownLines } : {}),
      // Every offered entry says what it reads before, even when that is nothing (a run, an import, a new list).
      read: e.read ?? null,
    };
  }
  if (isDeleteRoute(e.method, e.path)) return { ...rest, tier: 'excluded', reason: NO_DELETE_REASON };
  if (isRelayedWrite(e.method, e.path)) return { ...rest, tier: 'excluded', reason: RELAYED_REASON };
  if (deletesRowsUnallowed(e.method, e.path)) return { ...rest, tier: 'excluded', reason: ROWS_DELETE_REASON };
  if (allow?.ownLines?.length) return { ...e, ownLines: allow.ownLines, tier: e.tier === 'normal' ? 'high' : e.tier };
  return e;
}

export const CATALOG: readonly CatalogEntry[] = RAW_CATALOG.map(applyWriteRules);

/** A line's identity: its id, else its code or key. Null when it has none. */
const lineKey = (l: unknown): string | null => {
  if (!l || typeof l !== 'object' || Array.isArray(l)) return null;
  const o = l as Record<string, unknown>;
  for (const k of ['id', 'lineId', 'line_id', 'code', 'key']) if ((typeof o[k] === 'string' && o[k]) || typeof o[k] === 'number') return `${k}:${String(o[k])}`;
  return null;
};
/** Null when a proposal keeps every line the record has now; else why not (a dropped line is a delete). A line key
 *  that is sent must be a list, and the record read before must have that list to compare with. */
export function ownLinesRefusal(e: CatalogEntry, changes: Record<string, unknown> | unknown[], before: Record<string, unknown> | null): string | null {
  if (!e.ownLines?.length) return null;
  if (Array.isArray(changes)) return 'Not available through the AI Connector: it would replace the record\'s lines, which cannot be checked. Do it in the ERP.';
  for (const ol of e.ownLines) {
    if (!(ol.body in changes)) continue;
    const now = changes[ol.body];
    const was = before ? (ol.before in before ? before[ol.before] : Object.values(before).map(x => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>)[ol.before] : undefined)).find(x => x !== undefined)) : undefined;
    if (!Array.isArray(now) || !Array.isArray(was)) return `Not available through the AI Connector: ${ol.body} replaces the record's lines, and the lines it has now could not be read to check that none is dropped (a dropped line is a delete). Do it in the ERP.`;
    // A line the handler would skip is dropped too (the old lines are gone by the time it skips).
    const skipped = now.findIndex(l => !ol.written(l));
    if (skipped >= 0) return `Not done: line ${skipped + 1} of ${ol.body} would not be saved as sent, and the record's old lines are replaced first, so a line would be lost. The AI Connector never deletes anything. Fix that line, or do it in the ERP.`;
    if (now.length < was.length) return `Not done: ${ol.body} has ${now.length} line(s) and the record has ${was.length} now. The AI Connector never deletes anything, so it never drops a line. Send every line, or do it in the ERP.`;
    // Every line the record has now must be sent again, matched by its id (or code): [NEW] sent against [OLD] drops OLD.
    const sent = new Set(now.map(lineKey).filter((k): k is string => k !== null));
    for (const w of was) {
      const k = lineKey(w);
      if (k === null) return `Not available through the AI Connector: a line of ${ol.body} has no id to check that it is kept (a dropped line is a delete). Do it in the ERP.`;
      if (!sent.has(k)) return `Not done: ${ol.body} leaves out a line the record has now (${k}). The AI Connector never deletes anything, so it never drops a line. Send every line with its id, or do it in the ERP.`;
    }
  }
  return null;
}

export const moduleSwitchKey = (m: WriteModule) => `mcp.write.${m}`;
export const HIGH_SWITCH_KEY = 'mcp.write.high';
export const SWITCH_KEYS: readonly string[] = [...WRITE_MODULES.map(moduleSwitchKey), HIGH_SWITCH_KEY];

const BY_ID = new Map(CATALOG.map(e => [e.id, e]));
export const catalogEntry = (id: unknown): CatalogEntry | null => (typeof id === 'string' ? BY_ID.get(id) ?? null : null);

/* ---------- addresses ---------- */

/** One path segment: letters, digits, "_", "~" and "-" only, at most 120 characters (ids, codes and keys). No ".",
 *  "/", "%" or "?" (security review, 14 Dec 2026): nothing a router or URL parser could decode or normalise. */
const SEG = '[A-Za-z0-9_~-]{1,120}';
/** A value fillPath puts in one :param segment (see SEG). */
const SAFE_PARAM = /^[A-Za-z0-9_~-]{1,100}$/;
const compiled = new Map<string, RegExp>();
export function pathRegex(pattern: string): RegExp {
  let re = compiled.get(pattern);
  if (!re) {
    // The catalog paths hold only letters, digits, "/", "-" and ":name" segments: nothing else to escape.
    re = new RegExp(`^${pattern.split('/').map(s => (s.startsWith(':') ? SEG : s)).join('/')}$`);
    compiled.set(pattern, re);
  }
  return re;
}
const norm = (p: string) => String(p ?? '').split('?')[0].replace(/\/+$/, '');
export const entryMatches = (e: CatalogEntry, method: string, path: string) => e.method === method.toUpperCase() && pathRegex(e.path).test(norm(path));

/** Security review (14 Dec 2026): whether a request the AI Connector dispatches may land on `path` (the pathname
 *  after `new Request` normalised it). A read: the connector's read gate (mcpAccess.ts classifyPath: no blocked
 *  prefix, no /reveal), in the one spelling it was checked in. A write: one spelling too, and the address of a catalog
 *  entry the fence admits (the session middleware then matches the one permit, connectorDecision). */
export function connectorLandingOk(method: string, path: string): boolean {
  const m = String(method ?? '').toUpperCase();
  if (m === 'GET' || m === 'HEAD') {
    const d = classifyPath(path);
    return d.ok && (d.path === path || `${d.path}/` === path);
  }
  if (!path.startsWith('/api/') || !pathIsCanonical(path)) return false;
  // The red line, whatever the catalog says; and an address the catalog does not know is refused. A delete lands only
  // where its own entry was opened (mcpOpenActions.ts) and so is admitted by the fence.
  if (mustNeverOpen(path)) return false;
  const e = CATALOG.find(x => fenceAdmits(x) && entryMatches(x, m, path));
  if (!e) return false;
  return !!e.open || !isDeleteRoute(m, path);
}

export const paramNames = (pattern: string): string[] => pattern.split('/').filter(s => s.startsWith(':')).map(s => s.slice(1));

/** The pattern with its ":name" segments filled, or null when one is missing or not a safe segment (SAFE_PARAM: no
 *  ".", "/", "%", "?" or anything else that would need encoding). */
export function fillPath(pattern: string, params: Record<string, string>): string | null {
  let bad = false;
  const out = pattern.replace(/:(\w+)/g, (_, k: string) => {
    const v = params[k];
    if (typeof v !== 'string' || !SAFE_PARAM.test(v)) { bad = true; return ''; }
    return v;
  });
  return bad ? null : out;
}

/* ---------- bodies, query, tier ---------- */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Whether a write's JSON body fits the entry: only its keys ('any': a JSON object; 'list': a JSON array). No body (or
 *  an empty object) fits every entry. */
export function bodyAllowed(e: CatalogEntry, body: unknown): boolean {
  if (body === undefined) return true;
  if (e.body === 'list') return Array.isArray(body);
  if (!isObj(body)) return false;
  if (neverFields(e.method, e.path).some(k => k in body)) return false;
  if (e.body === 'any') return true;
  const keys = e.body;
  return Object.keys(body).every(k => keys.includes(k));
}

/** Whether a write's query string names only the entry's query keys. */
export function queryAllowed(e: CatalogEntry, search: string): boolean {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  for (const k of q.keys()) if (!(e.query ?? []).includes(k)) return false;
  return true;
}

/** The tier of one proposed change: the entry's, raised to high by a key (or value) its highWhen names. */
export function tierFor(e: CatalogEntry, changes: Record<string, unknown> | unknown[]): Tier {
  if (e.tier === 'excluded') return 'excluded';
  // Not on the reviewed allow-list: high, whatever the data file says (a second wall).
  if (e.tier !== 'normal' || !NORMAL_ALLOW.has(e.id)) return 'high';
  if (Array.isArray(changes)) return 'high';
  // The Connect rule: any address outside the company in a recipient field.
  for (const k of e.recipients ?? []) if (k in changes && outsideAddresses(changes[k]).length) return 'high';
  if (!e.highWhen) return 'normal';
  for (const [k, when] of Object.entries(e.highWhen)) {
    if (!(k in changes)) continue;
    if (when === 'any' || when.includes(changes[k])) return 'high';
  }
  return 'normal';
}

/** The tier once the record has been read (re-review of 76c24ac4): high when the stored record already notifies anyone
 *  outside the company (or cannot be checked), or its current state makes the change high. Else the tier from the
 *  change alone. */
export function tierWithBefore(e: CatalogEntry, changes: Record<string, unknown> | unknown[], before: Record<string, unknown> | null): Tier {
  const t = tierFor(e, changes);
  if (t !== 'normal') return t;
  if (e.storedRecipients?.length || e.highWhenBefore) {
    if (!before) return 'high';
    for (const k of e.storedRecipients ?? []) {
      if (!(k in before)) { if (k === e.storedRecipients![0]) return 'high'; continue; }
      if (outsideAddresses(before[k]).length) return 'high';
    }
    for (const [k, when] of Object.entries(e.highWhenBefore ?? {})) if (k in before && when.includes(before[k])) return 'high';
  }
  return 'normal';
}
/** The stored fields a normal proposal must find unchanged at confirm (who it would notify, the state that decided its tier). */
export const tierWatchKeys = (e: CatalogEntry): string[] => [...(e.storedRecipients ?? []), ...Object.keys(e.highWhenBefore ?? {})];

/** Whether a high-risk proposal of this entry can show what it changes (independent review of 4ec5f9a7): an entry with
 *  an address :param needs a read of that record (by id, or a list it is found in); one without needs to be a create
 *  (every field it will have is shown) or to read the whole thing it replaces. Anything else is never offered high. */
export const hasBeforeRead = (e: CatalogEntry) => (e.showsSentOnly ? true : e.path.includes(':') ? !!e.read : !!(e.create || e.read));

/** Whether the fence may admit a permit for this entry: every entry that is not excluded, plus the excluded ones a
 *  named propose_ tool uses inside its own confirmed step (`internal`). */
export const fenceAdmits = (e: CatalogEntry) => !mustNeverOpen(e.path)
  && (!!e.open || (!isDeleteRoute(e.method, e.path) && !isRelayedWrite(e.method, e.path) && !deletesRowsUnallowed(e.method, e.path)))
  && (e.tier !== 'excluded' || (e.internal?.length ?? 0) > 0);

/* ---------- limits ---------- */

/* No ceiling on how many actions a person may confirm in a day (owner, 25 Dec 2026; it was 30 normal and 10 high-risk
 * per 24 hours). Every action still needs its own yes or its own Approve, once, before it lapses. The per-minute guard
 * against a runaway loop is a different rule and stays: mcpMore.ts RATE_PER_MINUTE. */

/* ---------- the switches, said plainly ---------- */

export function switchRefusal(e: Pick<CatalogEntry, 'module'>, tier: Tier, on: { main: boolean; modules: Record<string, boolean>; high: boolean }): string | null {
  const off: string[] = [];
  if (!on.main) off.push('"Allow AI actions"');
  if (!on.modules[e.module]) off.push(`"${MODULE_LABELS[e.module]}" under AI write actions`);
  if (tier === 'high' && !on.high) off.push('"High-risk actions (delete, cancel, money, access, sending outside)" under AI write actions');
  if (!off.length) return null;
  return `Not available: switched off by your admin. Management can turn on ${off.join(' and ')} on System > AI Connector.`;
}

/* ---------- values shown in full ---------- */

/** The largest value a proposal shows (security review round 2, item B: every value in full, never cut). A larger one,
 *  or one that is not text (control characters), is refused with the reason instead. */
export const MAX_VALUE_CHARS = 4000;
/** How long a high-risk action waits for its approval in the ERP. */
export const APPROVAL_TTL_MS = 24 * 3600_000;
/** Where a high-risk action is approved (the ERP page; its own section of System > AI Connector). */
export const APPROVAL_PAGE = '/system/ai-connector?approvals=1';
/** confirm_action's answer for anything sent for approval: where to approve it, never a code or phrase. */
export const approvalReplyText = (origin: string, expiresAt: string, what = 'this is a high-risk action') => `Nothing was done from the chat: ${what}. It now waits for the person's own approval in the ERP. Ask them to open The Conts ERP > System > AI Connector > "AI actions waiting for your approval" (${origin}${APPROVAL_PAGE}) and click Approve, or Reject. It expires at ${expiresAt} if not approved.`;
/** A proposal's note when it will need that approval. */
export const OUTSIDE_APPROVAL_NOTE = 'It goes OUTSIDE the company, so it is never sent from the chat: after the person says yes, confirm_action sends it to them for approval in the ERP (System > AI Connector, "AI actions waiting for your approval"), where they click Approve within 24 hours.';

/** Characters that can make text on an approval card look like something else (independent review of 4ec5f9a7):
 *  zero-width and direction marks, bidi embeddings, overrides and isolates, line and paragraph separators, the BOM,
 *  and every C0 / C1 control except tab, newline and carriage return (normalised). The zero-width joiner (U+200D) is
 *  allowed: it joins emoji and some scripts and cannot reorder text (re-review of 76c24ac4). A value carrying one is refused, never shown. */
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200C\u200E\u200F\u202A-\u202E\u2066-\u2069\u2028\u2029\uFEFF]/;
/** Line breaks as one: \r\n and a lone \r become \n (re-review of 76c24ac4: \r is allowed, normalised). */
export function normaliseBreaks<T>(v: T): T {
  if (typeof v === 'string') return v.replace(/\r\n?/g, '\n') as T;
  if (Array.isArray(v)) return v.map(normaliseBreaks) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, normaliseBreaks(x)])) as T;
  return v;
}
export const hasUnsafeText = (t: string) => UNSAFE_TEXT.test(t);
/** The first unsafe character's code (for the reason), as U+XXXX. */
const unsafeCode = (t: string) => { const m = UNSAFE_TEXT.exec(t); return m ? `U+${m[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}` : ''; };
/** A field's path as words; a phrase ("The value") stays as it is. */
const keyWords = (key: string) => (/\s/.test(key) ? key : fieldLabel(key));
/** Null when a text can be shown as it is; else why not. */
export function textRefusal(t: string, key: string): string | null {
  return hasUnsafeText(t) ? `${keyWords(key)} contains a hidden or control character (${unsafeCode(t)}) that could make it look like something else. Write it without one.` : null;
}

/** Null when no text anywhere in a named action's payload (email, meeting, reply) carries a hidden or control
 *  character, and the one-line fields (subject, title, addresses) carry no line break either. Else why not. */
export function payloadTextRefusal(payload: unknown): string | null {
  const ONE_LINE = new Set(['subject', 'title', 'to', 'cc', 'bcc', 'guestEmails', 'recipients', 'fromAddress', 'mailbox', 'organizer', 'attendees', 'videoUrl', 'roomId']);
  const walk = (v: unknown, key: string, line: boolean, depth: number): string | null => {
    if (depth > 20) return `${keyWords(key)} is nested too deeply to show.`;
    if (typeof v === 'string') {
      if (hasUnsafeText(v)) return textRefusal(v, key);
      if (line && /[\r\n\t]/.test(v)) return `${keyWords(key)} must be on one line.`;
      return null;
    }
    if (Array.isArray(v)) { for (let i = 0; i < v.length; i++) { const r = walk(v[i], key, line, depth + 1); if (r) return r; } return null; }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (hasUnsafeText(k)) return textRefusal(k, 'A field name');
        const r = walk(x, k, line || ONE_LINE.has(k), depth + 1); if (r) return r;
      }
    }
    return null;
  };
  return walk(payload, 'The value', false, 0);
}

/** Null when every value can be shown in full, else why the proposal is refused. Walks nested lists and objects. */
export function valueRefusal(values: Record<string, unknown> | unknown[] | unknown): string | null {
  const walk = (v: unknown, key: string, depth: number): string | null => {
    if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return null;
    if (depth > 20) return `${keyWords(key)} is nested too deeply to show. Do it in the ERP.`;
    if (typeof v === 'string') {
      if (hasUnsafeText(v)) return textRefusal(v, key);
    } else if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) { const r = walk(v[i], `${key}[${i}]`, depth + 1); if (r) return r; }
    } else if (typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (hasUnsafeText(k)) return textRefusal(k, `A field name in ${key}`);
        const r = walk(x, `${key}.${k}`, depth + 1); if (r) return r;
      }
    }
    const t = typeof v === 'string' ? v : JSON.stringify(v);
    if (t.length > MAX_VALUE_CHARS) return `${keyWords(key)} is ${t.length} characters long: over the ${MAX_VALUE_CHARS} that can be shown in full. Do it in the ERP, or split it into smaller changes.`;
    return null;
  };
  if (Array.isArray(values)) return walk(values, 'The list', 0);
  if (values && typeof values === 'object') {
    for (const [k, v] of Object.entries(values as Record<string, unknown>)) {
      if (hasUnsafeText(k)) return textRefusal(k, 'A field name');
      const r = walk(v, k, 0); if (r) return r;
    }
    return null;
  }
  return walk(values, 'The value', 0);
}

/* ---------- inside or outside the company (the Connect rule) ---------- */

/** The company's own mail domains (The Conts and Dream Crafter; a subdomain counts). ONLY these are inside: the
 *  sender's own domain is not (independent review of 4ec5f9a7); gmail.com and every other domain are outside. */
export const COMPANY_DOMAINS = ['theconts.com', 'dreamcrafter.my'] as const;
const ADDRESS = /[^\s<>"'(),;:\[\]\\]+@[^\s<>"'(),;:\[\]\\]+/g;
/** Every address in a value: lists, "a@x.com, b@y.com; c@z.com", display names ("Boss <x@gmail.com>",
 *  "boss@theconts.com" <x@gmail.com>: both found). A part with no address at all is kept as it is (cannot be checked:
 *  counted as outside). Lower case. */
export function addressesIn(v: unknown): string[] {
  const out: string[] = [];
  const add = (x: unknown) => {
    if (Array.isArray(x)) { x.forEach(add); return; }
    if (x === null || x === undefined) return;
    if (typeof x === 'object') {
      // An object with no address in it (a guest with no email) cannot be checked: counted as outside.
      const o = x as Record<string, unknown>;
      const v = o.email ?? o.address ?? o.to;
      if ((typeof v === 'string' && v.trim()) || Array.isArray(v)) add(v); else out.push('(no address)');
      return;
    }
    for (const part of String(x).split(/[,;\n]/)) {
      const p = part.trim();
      if (!p) continue;
      const found = p.match(ADDRESS);
      if (found?.length) out.push(...found.map(a => a.toLowerCase().replace(/\.+$/, '')));
      else out.push(p.toLowerCase());
    }
  };
  add(v);
  return [...new Set(out)];
}
/** Whether one address is outside the company: anything that is not exactly x@theconts.com / x@dreamcrafter.my or a
 *  subdomain of them (a look-alike such as theconts.com.evil.example or notheconts.com is outside). */
export function isOutside(address: string): boolean {
  const a = address.trim().toLowerCase();
  const at = a.lastIndexOf('@');
  if (at <= 0 || a.indexOf('@') !== at) return true;
  const d = a.slice(at + 1).replace(/\.+$/, '');
  if (!/^[a-z0-9.-]+$/.test(d)) return true;
  return !COMPANY_DOMAINS.some(o => d === o || d.endsWith(`.${o}`));
}
/** The addresses in these values that are outside the company. */
export const outsideAddresses = (...values: unknown[]) => addressesIn(values).filter(isOutside);

/* ---------- the normal tier: an explicit, reviewed allow-list ---------- */

/** The ONLY catalog entries that may run on one confirm in the chat (independent review of 4ec5f9a7: the tiering is
 *  inverted). Each was reviewed: an internal record, no money, pay, payouts, owner statements, prices or rates, no
 *  access, nothing sent or invited outside (meeting_book / meetings_meetings_update turn high for any outside guest,
 *  `recipients`). `highWhen` still raises some of them per call. Every other entry is high: never done from the chat.
 *  src/lib/mcpCatalog.test.mjs keeps the catalog data in step with this list. */
export const NORMAL_ALLOW: ReadonlySet<string> = new Set([
  // cleaning
  // (re-review of 76c24ac4: creating a job, assigning cleaners and planning feed cleaner pay: high or excluded)
  'housekeeping_guest_left', 'cleaning_job_update', 'housekeeping_tasks_checklist_create', 'housekeeping_tasks_start',
  // messages and reviews: read flags and drafts only (nothing sent)
  'messages_threads_update', 'messages_threads_draft', 'reviews_draft',
  // maintenance
  'maintenance_issues_create', 'maintenance_job_update', 'maintenance_issues_kind_set', 'maintenance_issues_need_outsource',
  'maintenance_issues_pass_key_done', 'maintenance_issues_start', 'maintenance_issues_support', 'maintenance_issues_windows_create',
  // (meetings are not here any more: the Meetings hub decides what a change does to the people invited, so every
  //  meeting write was opened as high instead, and waits for the person's own Approve in the ERP. Owner, 22 Dec 2026.)
  // reservations
  'reservation_status', 'reservation_details',
  // supply chain reference data
  'categories_create', 'categories_update', 'product_models_create', 'product_models_update', 'residence_rules_create', 'residence_rules_update',
  'unit_bed_sizes_create', 'unit_bed_sizes_update', 'unit_layout_types_create', 'unit_layout_types_update', 'vehicles_create', 'vehicles_update',
  'fleet_health_create', 'fleet_health_update', 'rate_cards_compute',
  // system: the person's own screen
  'it_support_tickets_confirm', 'notifications_update', 'table_layouts_create', 'table_layouts_update', 'table_layouts_columns_set',
  // units
  'inventory_update', 'units_readiness_update', 'properties_channels_lookup', 'units_channels_lookup',
]);
