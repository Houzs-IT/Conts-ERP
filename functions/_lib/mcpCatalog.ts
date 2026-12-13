/**
 * The AI Connector's write catalog, the rules (owner, 13 Dec 2026: every write usable through the connector, as the
 * signed-in person, with exactly their permissions and company scope). The entries themselves are in
 * mcpCatalogData.ts, one per POST / PUT / PATCH / DELETE route; src/lib/mcpCatalog.test.mjs keeps the two in step
 * with the functions/api file tree.
 *
 *   tiers       normal: one confirm_action. high (deletes, cancels, voids, money, sending outside the company): never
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
 *   limits      one rule for every confirmed action: DAILY_LIMITS per person per 24 hours, normal and high counted apart.
 *
 * Pure: unit-tested in src/lib/mcpCatalog.test.mjs.
 */
import { CATALOG } from './mcpCatalogData';

export { CATALOG };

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
  readonly internal?: readonly string[];
  readonly reason?: string;
}

export const moduleSwitchKey = (m: WriteModule) => `mcp.write.${m}`;
export const HIGH_SWITCH_KEY = 'mcp.write.high';
export const SWITCH_KEYS: readonly string[] = [...WRITE_MODULES.map(moduleSwitchKey), HIGH_SWITCH_KEY];

const BY_ID = new Map(CATALOG.map(e => [e.id, e]));
export const catalogEntry = (id: unknown): CatalogEntry | null => (typeof id === 'string' ? BY_ID.get(id) ?? null : null);

/* ---------- addresses ---------- */

/** One path segment: no "/", never "." or "..", at most 120 characters (ids, codes and keys, URL-encoded). */
const SEG = '(?!\\.{1,2}(?:/|$))[A-Za-z0-9._~%-]{1,120}';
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

export const paramNames = (pattern: string): string[] => pattern.split('/').filter(s => s.startsWith(':')).map(s => s.slice(1));

/** The pattern with its ":name" segments filled (each encoded), or null when one is missing or not a safe segment. */
export function fillPath(pattern: string, params: Record<string, string>): string | null {
  let bad = false;
  const out = pattern.replace(/:(\w+)/g, (_, k: string) => {
    const v = params[k];
    if (typeof v !== 'string' || !v || v.length > 100 || v === '.' || v === '..') { bad = true; return ''; }
    return encodeURIComponent(v);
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
  if (e.tier !== 'normal' || !e.highWhen || Array.isArray(changes)) return e.tier;
  for (const [k, when] of Object.entries(e.highWhen)) {
    if (!(k in changes)) continue;
    if (when === 'any' || when.includes(changes[k])) return 'high';
  }
  return 'normal';
}

/** Whether the fence may admit a permit for this entry: every entry that is not excluded, plus the excluded ones a
 *  named propose_ tool uses inside its own confirmed step (`internal`). */
export const fenceAdmits = (e: CatalogEntry) => e.tier !== 'excluded' || (e.internal?.length ?? 0) > 0;

/* ---------- limits ---------- */

/** Confirmed actions per person in any 24 hours: normal (every named action and normal-tier change) and high, counted
 *  apart. The one daily rule of the connector. */
export const DAILY_LIMITS = { normal: 30, high: 10 } as const;

export function dailyLimitRefusal(tier: 'normal' | 'high', done: { normal: number; high: number }): string | null {
  const max = DAILY_LIMITS[tier];
  if (done[tier] < max) return null;
  return `Not done: the limit of ${max} ${tier === 'high' ? 'high-risk ' : ''}AI actions in 24 hours is reached. Do it in the ERP instead.`;
}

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

/** Null when every value can be shown in full, else why the proposal is refused. */
export function valueRefusal(values: Record<string, unknown> | unknown[] | unknown): string | null {
  const walk = (v: unknown, key: string): string | null => {
    if (v === null || v === undefined || typeof v === 'number' || typeof v === 'boolean') return null;
    const t = typeof v === 'string' ? v : JSON.stringify(v);
    // eslint-disable-next-line no-control-regex
    if (typeof v === 'string' && /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v)) return `${key} is not plain text (binary data cannot be shown). Do it in the ERP.`;
    if (t.length > MAX_VALUE_CHARS) return `${key} is ${t.length} characters long: over the ${MAX_VALUE_CHARS} a proposal can show in full. Do it in the ERP, or split it into smaller changes.`;
    return null;
  };
  if (Array.isArray(values)) return walk(values, 'The list');
  if (values && typeof values === 'object') {
    for (const [k, v] of Object.entries(values as Record<string, unknown>)) { const r = walk(v, k); if (r) return r; }
    return null;
  }
  return walk(values, 'The value');
}
