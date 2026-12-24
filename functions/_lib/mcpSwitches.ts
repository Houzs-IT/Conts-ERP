/**
 * The AI action switches on System > AI Connector, one look for every system (owner, 14 Dec 2026; the IT Hub's
 * houzs-hub docs/ai-connector-page-spec.md). Every switch the page shows: the main "Allow AI actions", the two named
 * write actions (round 4b), one per write catalog module and the high-risk one. Each row carries the words the page
 * shows (name, what it changes, the permission it needs), so the page never writes module text itself.
 *
 * Changing switches (one, or "Turn all on" / "Turn all off") is ONE database transaction: the switches that differ are
 * written and each writes its audit row in that same transaction, so a failed audit row leaves every switch as it was.
 * Turn all sends `expected`, the switches its dialog listed: when the switches it would change are not exactly those,
 * nothing changes and the page gets a 409. Only management (the single switch's own gate), only from the ERP's own
 * page (same origin), and never through the AI Connector.
 *
 * Pure apart from the store it is given (functions/_lib/mcpSwitchStore.ts is the Postgres one): unit-tested in
 * src/lib/mcpSwitches.test.mjs.
 */
import { AREAS } from './access';
import { ACTIONS_SETTING_KEY, ACTION_TTL_MS } from './mcpActions';
import { CATALOG, HIGH_SWITCH_KEY, MODULE_LABELS, WRITE_MODULES, moduleSwitchKey, type WriteModule } from './mcpCatalog';
import { MCP_ACTION_HEADER, MCP_INNER_HEADER } from './mcpInner';
import { WRITE_ACTIONS, WRITE_ACTION_LABELS, writeSettingKey, type WriteAction } from './mcpWrite';

export const MAIN_SWITCH_KEY = ACTIONS_SETTING_KEY;
export const MAIN_SWITCH_NAME = 'Allow AI actions';
export const HIGH_SWITCH_NAME = 'High-risk actions';
export const STALE_MESSAGE = 'The switches changed since you opened this. Check the list again.';
export const HISTORY_PAGE_SIZE = 25;
export const HISTORY_MAX_PAGE = 400;
/** The audit row of one switch change (before and after { enabled }, after's `note` says "Turn all on" / "Turn all off"). */
export const SWITCH_AUDIT_ACTION = 'ai_connector.switch';
/** The rows the single switches wrote before this page (still shown in Change history). */
export const OLD_SWITCH_AUDIT_ACTIONS = ['ai_connector.actions', 'ai_connector.write_action', 'ai_connector.write_switch'] as const;

/** What each module's switch lets the AI change, in the ERP's own words (from the catalog's entries). */
export const MODULE_CHANGES: Record<WriteModule, string> = {
  reservations: 'Reservations and guests: status, times, staff notes, dates and amounts, late checkouts, payments, invoices and receipts.',
  cleaning: 'Cleaning jobs: day, time, type, checklist, start and done, assigning cleaners, and the cleaner roster.',
  maintenance: 'Repair jobs: report, change, start and end, quotes, visits and parts, the parts store and the job list with its prices.',
  units: 'Units and buildings: details, inventory, channel connections, owner contracts and readiness.',
  owners: 'Owners and their contracts: details, contract terms, statement charges and credits, and the bank list.',
  finance: 'Expenses, utility bills, payment requests and owner statement lines.',
  hr: 'Attendance, leave, public holidays, working hours, clock-in sites, pay slips, advances and penalties.',
  growth: 'Guest messages, saved replies, review replies and guest review rules and templates.',
  supply_chain: 'Supply chain lists: products, categories, fabrics, customers, suppliers, drivers, vehicles, zones and rate cards.',
  meetings: 'Meetings: nothing for now. Every Meetings change is passed on to the Meetings hub, where what it deletes cannot be checked, so the AI Connector never makes one.',
  system: "The person's own notices, saved table views and column order, and confirming an IT support request is solved.",
};

const NAMED_CHANGES: Record<WriteAction, string> = {
  mail_reply: "Replies to an email waiting for the person in Mail Center, from that email's mailbox. Not sent if a colleague replies first. Only for people whose Mail Center is already open.",
  note: "Adds one dated line with the person's name to a reservation's staff notes or a cleaning job's notes for the cleaner.",
};
const NAMED_NEEDS: Record<WriteAction, string> = {
  mail_reply: 'Mail Center, and the email is theirs or unassigned in their own mailbox',
  note: 'Reservations (Edit) for a reservation note; Cleaning (Edit) for a cleaning job note',
};

const AREA_LABEL = new Map(AREAS.map(a => [a.key, a.label]));
const LEVEL_WORD: Record<string, string> = { view: 'View', edit: 'Edit', full: 'Full' };

/** One catalog `need` in words: "area:hr:edit" -> "Employees (Edit)", "manage" -> "management", "ownGrant:x" -> "X (given person by person)". */
export function needWords(need: readonly string[]): string {
  if (!need.length) return "signed in only (the record's own rules still apply)";
  return need.map(n => {
    if (n === 'manage') return 'management';
    const [kind, area, level] = n.split(':');
    const label = AREA_LABEL.get(area ?? '') ?? area ?? n;
    if (kind === 'ownGrant') return `${label} (given person by person)`;
    return `${label} (${LEVEL_WORD[level ?? ''] ?? level})`;
  }).join(' + ');
}

/** The permission most of the module's actions need first, then any others some actions need. */
export function moduleNeedsText(module: WriteModule): string {
  const counts = new Map<string, number>();
  for (const e of CATALOG) {
    if (e.module !== module || e.tier === 'excluded') continue;
    const text = needWords(e.need);
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  const [main, ...others] = [...counts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([text]) => text);
  return others.length ? `${main}; some actions: ${others.join('; ')}` : (main ?? 'Nothing: no action in this group is offered.');
}

export type SwitchGroup = 'main' | 'named' | 'catalog';
export interface SwitchDef { key: string; label: string; name: string; changes: string; needs: string; isHighRisk: boolean; group: SwitchGroup }

const moduleName = (m: WriteModule) => MODULE_LABELS[m].replace(/\s*\(.*\)$/, '');

/** Every switch, main first, then the rows of "AI write actions" in page order (the high-risk one last). */
export const SWITCHES: readonly SwitchDef[] = [
  { key: MAIN_SWITCH_KEY, label: MAIN_SWITCH_NAME, name: MAIN_SWITCH_NAME, changes: '', needs: '', isHighRisk: false, group: 'main' },
  ...WRITE_ACTIONS.map((a): SwitchDef => ({ key: writeSettingKey(a), label: WRITE_ACTION_LABELS[a], name: WRITE_ACTION_LABELS[a], changes: NAMED_CHANGES[a], needs: NAMED_NEEDS[a], isHighRisk: false, group: 'named' })),
  ...WRITE_MODULES.map((m): SwitchDef => ({ key: moduleSwitchKey(m), label: MODULE_LABELS[m], name: moduleName(m), changes: MODULE_CHANGES[m], needs: moduleNeedsText(m), isHighRisk: false, group: 'catalog' })),
  {
    key: HIGH_SWITCH_KEY, label: 'High-risk actions (cancels, money, users and access, sending outside the company)', name: HIGH_SWITCH_NAME,
    changes: 'Cancels, money, users and access, and anything sent outside the company (never a delete: the AI Connector never deletes anything). Never done from the chat: the person approves each one on their AI Connector page (24 hours, then it lapses).',
    needs: "the same as the action's module, whose switch must be on too", isHighRisk: true, group: 'catalog',
  },
];
const BY_KEY = new Map(SWITCHES.map(s => [s.key, s]));
export const switchName = (key: string): string => BY_KEY.get(key)?.name ?? key;
export const isSwitchKey = (key: unknown): key is string => typeof key === 'string' && BY_KEY.has(key);

/** Which migrations are in: 0380 (the main switch), 0396 (the named write actions), 0475 (the write catalog). */
export interface Readiness { actions: boolean; named: boolean; catalog: boolean }
/** The switches this system can change now: a group whose database update is missing is not on the page. */
export const availableSwitches = (r: Readiness): SwitchDef[] =>
  !r.actions ? [] : SWITCHES.filter(s => s.group === 'main' || (s.group === 'named' ? r.named : r.catalog));

/** The overview's `actions`: the main switch and one row per write switch. There is no daily ceiling to report
 *  (owner 25 Dec 2026): what the page states instead is the confirmation and the approval, which did not change. */
export function actionsState(r: Readiness, on: ReadonlySet<string>) {
  const list = availableSwitches(r).filter(s => s.group !== 'main');
  return {
    ready: r.actions,
    enabled: r.actions && on.has(MAIN_SWITCH_KEY),
    confirmMinutes: ACTION_TTL_MS / 60_000,
    list: list.map(s => ({ key: s.key, label: s.label, name: s.name, changes: s.changes, needs: s.needs, isHighRisk: s.isHighRisk, enabled: on.has(s.key) })),
  };
}

/* ---------- changing switches: one transaction ---------- */

export interface SwitchAuditRow { key: string; before: boolean; after: boolean; note: string | null }
/** One open transaction. Everything a transaction does is undone when `fn` throws. */
export interface SwitchTx {
  /** Serialises switch changes: two admins at once cannot both see "off" and both write it. */
  lock(): Promise<void>;
  /** The keys of these that are on now. */
  readOn(keys: readonly string[]): Promise<Set<string>>;
  write(key: string, on: boolean): Promise<void>;
  /** Throws when the row is not written, which undoes the whole transaction. */
  audit(row: SwitchAuditRow): Promise<void>;
}
export interface SwitchStore { transaction<T>(fn: (tx: SwitchTx) => Promise<T>): Promise<T> }

export interface SwitchRequest { keys: readonly string[]; enabled: boolean; expected: readonly string[] | null; note: string | null }
export interface SwitchResult { matches: boolean; wouldChange: string[]; changed: { key: string; before: boolean; after: boolean }[] }

const sameSet = (a: readonly string[], b: readonly string[]) => {
  const x = new Set(a), y = new Set(b);
  return x.size === y.size && [...x].every(k => y.has(k));
};

/** Sets every key to `enabled` in ONE transaction, with one audit row per switch that actually changes. With
 *  `expected` (Turn all), only when the switches that would change are exactly those; otherwise nothing changes. */
export async function setSwitches(store: SwitchStore, req: SwitchRequest): Promise<SwitchResult> {
  const unknown = req.keys.find(k => !isSwitchKey(k));
  if (unknown !== undefined) throw new Error(`Unknown AI action switch: ${unknown}`);
  const keys = [...new Set(req.keys)];
  if (!keys.length) return { matches: true, wouldChange: [], changed: [] };
  return store.transaction(async tx => {
    await tx.lock();
    const on = await tx.readOn(keys);
    const diff = keys.filter(k => on.has(k) !== req.enabled).sort();
    if (req.expected !== null && !sameSet(diff, req.expected)) return { matches: false, wouldChange: diff, changed: [] };
    const changed: SwitchResult['changed'] = [];
    for (const key of diff) {
      await tx.write(key, req.enabled);
      await tx.audit({ key, before: !req.enabled, after: req.enabled, note: req.note });
      changed.push({ key, before: !req.enabled, after: req.enabled });
    }
    return { matches: true, wouldChange: diff, changed };
  });
}

/* ---------- who may change them ---------- */

/** Admin changes only from the ERP's own page: Sec-Fetch-Site when the browser sends it (it survives the dev proxy),
 *  else an Origin that is this host. A request with neither is refused. */
export function refuseOtherOrigin(request: Request): Response | null {
  const site = request.headers.get('sec-fetch-site');
  const origin = request.headers.get('origin');
  const own = site ? site === 'same-origin' : origin === new URL(request.url).origin;
  return own ? null : failJson('FORBIDDEN', "AI action switches can only be changed on the ERP's own AI Connector page.", 403);
}

/** The AI never switches its own actions on: a request that came through the AI Connector (a connector token, its
 *  headers, or a write it set off) is refused. */
export function refuseConnector(request: Request, viaConnector: boolean): Response | null {
  const h = request.headers;
  const token = /^\s*bearer\s/i.test(h.get('authorization') ?? '');
  const connectorHeader = h.has(MCP_INNER_HEADER) || h.has(MCP_ACTION_HEADER);
  return viaConnector || token || connectorHeader
    ? failJson('FORBIDDEN', 'AI action switches can only be changed on the AI Connector page, never through the AI.', 403)
    : null;
}

export function failJson(code: string, message: string, status: number, extra: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({ error: { code, message }, ...extra }), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
}
const okJson = (data: unknown) => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json; charset=utf-8' } });

export interface RouteDeps {
  /** Signed in and management (the single switch's own gate): null, or the refusal to return. */
  gate(): Promise<Response | null>;
  /** Whether this request came through the AI Connector (functions/api/_middleware.ts marks it via 'ai_connector'). */
  viaConnector: boolean;
  readiness(): Promise<Readiness>;
  store(): SwitchStore;
  /** The overview's `actions`, read after the change. */
  state(): Promise<unknown>;
}

const asKeyList = (v: unknown): string[] | null => (Array.isArray(v) && v.every(k => typeof k === 'string') ? v as string[] : null);

/** POST /api/ai-connector/admin/settings/all { enabled, expected }: every switch on the page, all or none. */
export async function switchesAllRoute(request: Request, deps: RouteDeps): Promise<Response> {
  const refused = refuseConnector(request, deps.viaConnector) ?? refuseOtherOrigin(request) ?? await deps.gate();
  if (refused) return refused;
  const body = await request.json().catch(() => null) as { enabled?: unknown; expected?: unknown } | null;
  const expected = asKeyList(body?.expected);
  if (typeof body?.enabled !== 'boolean' || !expected) return failJson('VALIDATION', 'Say enabled (true or false) and expected, the switches you were shown.', 422);
  const ready = await deps.readiness();
  const keys = availableSwitches(ready).map(s => s.key);
  if (!keys.length) return failJson('NOT_CONFIGURED', 'AI actions are not set up on this system yet: their database update (migration 0380) has not been applied.', 503);
  const outcome = await setSwitches(deps.store(), { keys, enabled: body.enabled, expected, note: body.enabled ? 'Turn all on' : 'Turn all off' });
  if (!outcome.matches) return failJson('SWITCHES_CHANGED', STALE_MESSAGE, 409, { wouldChange: outcome.wouldChange, actions: await deps.state() });
  return okJson({ ok: true, changed: outcome.changed.map(c => c.key), actions: await deps.state() });
}

/* ---------- Change history ---------- */

export interface HistoryRow { id: string | number; occurred_at: string | Date; actor_label: string | null; entity_id: string; before_state: unknown; after_state: unknown }

/** The page asked for, a whole number from 1 to HISTORY_MAX_PAGE (anything else is page 1, or the last allowed). */
export const historyPage = (raw: string | null): number => Math.min(HISTORY_MAX_PAGE, Math.max(1, Math.floor(Number(raw ?? 1)) || 1));

const stateObj = (v: unknown): Record<string, unknown> => {
  if (typeof v === 'string') { try { return stateObj(JSON.parse(v)); } catch { return {}; } }
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};
};
/** { enabled } on the rows written here; { <key>: bool } or { actionsEnabled: bool } on the older single-switch rows. */
const enabledOf = (v: unknown): boolean => {
  const o = stateObj(v);
  if (typeof o.enabled === 'boolean') return o.enabled;
  return Object.values(o).find(x => typeof x === 'boolean') === true;
};

export function historyChange(r: HistoryRow) {
  const after = stateObj(r.after_state);
  return {
    id: String(r.id),
    at: r.occurred_at instanceof Date ? r.occurred_at.toISOString() : String(r.occurred_at),
    by: r.actor_label ?? '',
    key: r.entity_id,
    name: switchName(r.entity_id),
    before: enabledOf(r.before_state),
    after: enabledOf(r.after_state),
    note: typeof after.note === 'string' ? after.note : '',
  };
}
