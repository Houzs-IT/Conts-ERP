// Conts only (Dream Crafter AI Connector writes): the AI action switches on Settings > AI Connector, one look for every
// system (owner, 14 Dec 2026; houzs-hub docs/ai-connector-page-spec.md). Every switch the page shows: the main "Allow AI
// actions" (mcp.write.enabled), one per module (mcp.write.<module>) and the high-risk one (mcp.write.high), each row with
// the words the page shows (name, what it changes, the permission it needs), so the page never writes module text.
//
// Changing switches (one, or "Turn all on" / "Turn all off") is ONE SQL statement: the rows are locked, only the
// switches that differ are written, and each writes its audit_events row in that same statement, so a failed audit row
// leaves every switch as it was. Turn all sends `expected`, the switches its dialog listed: when the switches it would
// change are not exactly those, nothing changes (the route answers 409). A switch already in place writes no row.
import type { WriteDb } from "../write/types";
import { DAILY_WRITE_LIMIT } from "../write/limits";
import { HIGH_SWITCH, MAIN_SWITCH, moduleSwitch } from "../write/flow";
import { PROPOSAL_TTL_MS } from "../write/store";
import { WRITE_CATALOG } from "./catalog.generated";
import { WRITE_MODULES } from "./modules";

export const MAIN_SWITCH_NAME = "Allow AI actions";
export const HIGH_SWITCH_NAME = "High-risk actions";
export const STALE_MESSAGE = "The switches changed since you opened this. Check the list again.";
/** The audit_events action of one switch change (the Settings > Activity trail reads it too). */
export const SWITCH_AUDIT_ACTION = "settings.ai_connector_write";
export const HISTORY_PAGE_SIZE = 25;
export const HISTORY_MAX_PAGE = 400;

/** What each module's switch lets the AI change, in the app's own words. */
export const MODULE_CHANGES: Readonly<Record<string, string>> = {
  service_cases: "Service cases: details, status, their orders and approvals.",
  renovation: "Renovation projects: details, schedules, site receipts, amendments and handover.",
  projects: "Fair and event projects: projects, venues, sales entries and brand share links.",
  sales: "Quotations, sales orders and their amendments, returns and sales settings.",
  purchasing: "Purchase orders, goods received, purchase returns, suppliers, production orders and MRP.",
  consignment: "Consignment orders, notes, receives and returns.",
  delivery: "Delivery orders, trips, delivery planning, drivers, zones, rate cards and slips.",
  inventory: "Stock, warehouses, stock transfers, stock takes and fabric tracking.",
  products: "Products, models, categories, add-ons, price rules and campaigns.",
  accounting: "Invoices, receipts, payment vouchers, credit notes, claims and the accounts.",
  fleet: "Lorries, their service records and fleet maintenance.",
  hr: "Staff records and HR.",
  access: "Departments and company details. Accounts, sign-in, roles and positions are never offered.",
  announcements: "Announcements.",
  memos: "Memos.",
  system: "System settings, screen layouts and other app-wide records.",
};

const moduleName = (label: string) => label.replace(/\s*\(.*\)$/, "");

/** The permission most of the module's actions need first, then any others some actions need. */
export function moduleNeedsText(module: string): string {
  const counts = new Map<string, number>();
  for (const e of WRITE_CATALOG) {
    if (e.module !== module || e.tier === "excluded") continue;
    const text = e.permission || "signed in only (the route's own rules still apply)";
    counts.set(text, (counts.get(text) ?? 0) + 1);
  }
  if (!counts.size) return "no action of this module is offered to the AI";
  const [main, ...others] = [...counts].sort((a, b) => b[1] - a[1] || a[0].length - b[0].length).map(([text]) => text);
  return others.length ? `${main}; some actions: ${others.slice(0, 4).join("; ")}${others.length > 4 ? `; and ${others.length - 4} more` : ""}` : main;
}

export interface SwitchDef { key: string; label: string; name: string; changes: string; needs: string; isHighRisk: boolean }

/** Every switch, main first, then the rows of "AI write actions" in page order (the high-risk one last). */
export const SWITCHES: readonly SwitchDef[] = [
  { key: MAIN_SWITCH, label: MAIN_SWITCH_NAME, name: MAIN_SWITCH_NAME, changes: "", needs: "", isHighRisk: false },
  ...Object.entries(WRITE_MODULES).map(([module, label]): SwitchDef => ({
    key: moduleSwitch(module), label, name: moduleName(label), changes: MODULE_CHANGES[module] ?? "", needs: moduleNeedsText(module), isHighRisk: false,
  })),
  {
    key: HIGH_SWITCH,
    label: "High-risk actions (money, deleting or cancelling, approving or posting, sending outside)",
    name: HIGH_SWITCH_NAME,
    changes: "Money, deleting or cancelling, approving or posting, and anything sent outside the company. Never done from the chat: the person approves each one on their AI actions page (24 hours, then it lapses).",
    needs: "the same as the action's module, whose switch must be on too",
    isHighRisk: true,
  },
];
export const SWITCH_KEYS: readonly string[] = SWITCHES.map((s) => s.key);
const BY_KEY = new Map(SWITCHES.map((s) => [s.key, s]));
export const switchName = (key: string): string => BY_KEY.get(key)?.name ?? key;

/** The page's `actions`: the main switch, the daily limits and one row per write switch. */
export function actionsState(on: ReadonlySet<string>) {
  return {
    enabled: on.has(MAIN_SWITCH),
    perDay: DAILY_WRITE_LIMIT.normal,
    perDayHigh: DAILY_WRITE_LIMIT.high,
    confirmMinutes: PROPOSAL_TTL_MS / 60_000,
    list: SWITCHES.filter((s) => s.key !== MAIN_SWITCH).map((s) => ({ ...s, enabled: on.has(s.key) })),
  };
}

/* ---------- changing switches: one statement ---------- */

/** Missing rows read as off, so seeding them off changes nothing; it gives the next statement a row to lock, so two
 *  admins at once cannot both see "off" and both write an off-to-on row. */
export const SEED_SWITCHES_SQL = `INSERT INTO app_settings (key, value) SELECT k, '{"value":false}' FROM jsonb_array_elements_text(?::text::jsonb) AS k ORDER BY k ON CONFLICT (key) DO NOTHING`;

/** Whether a stored value is on, as services/email.ts setSetting stores it ({"value": true}) or a bare true / 1. */
const ON_SQL = `(COALESCE(locked.value, '') ~ '^\\s*(true|1|"true"|"1")\\s*$' OR COALESCE(locked.value, '') ~ '"value"\\s*:\\s*(true|1|"true"|"1")\\s*[,}]')`;

/** ONE statement: the switches and their audit rows commit together or not at all. Rows are locked first, in key order
 *  (so two Turn-alls at once queue behind each other instead of deadlocking); only the
 *  switches that differ are written, and only if they are exactly the ones the admin was shown (expected), else none. */
export const SET_SWITCHES_SQL = `WITH wanted AS (SELECT DISTINCT jsonb_array_elements_text(?::text::jsonb) AS key),
    locked AS MATERIALIZED (SELECT key, value FROM app_settings WHERE key IN (SELECT key FROM wanted) ORDER BY key FOR UPDATE),
    prior AS (SELECT wanted.key, ${ON_SQL} AS enabled FROM wanted LEFT JOIN locked ON locked.key = wanted.key),
    diff AS (SELECT key, enabled FROM prior WHERE enabled <> ?::boolean),
    expected AS (SELECT jsonb_array_elements_text(?::text::jsonb) AS key),
    gate AS (SELECT (NOT ?::boolean) OR (NOT EXISTS (SELECT key FROM diff EXCEPT SELECT key FROM expected) AND NOT EXISTS (SELECT key FROM expected EXCEPT SELECT key FROM diff)) AS ok),
    changed AS (
      INSERT INTO app_settings (key, value, updated_at, updated_by)
      SELECT key, ?::text, ?::text, ?::bigint FROM diff WHERE (SELECT ok FROM gate)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by
      RETURNING key),
    audited AS (
      INSERT INTO audit_events (actor_id, actor_email, action, entity_type, entity_id, summary, meta, ip, request_id)
      SELECT ?::int, ?::text, '${SWITCH_AUDIT_ACTION}', 'app_setting', diff.key, diff.key || ?::text,
             json_build_object('key', diff.key, 'value', ?::boolean, 'before', diff.enabled, 'note', ?::text)::text, ?::text, ?::text
        FROM diff JOIN changed ON changed.key = diff.key
      RETURNING entity_id)
    SELECT (SELECT ok FROM gate) AS ok,
      (SELECT COALESCE(json_agg(key ORDER BY key), '[]') FROM diff)::text AS would_change,
      (SELECT COALESCE(json_agg(entity_id ORDER BY entity_id), '[]') FROM audited)::text AS changed`;

export interface SwitchActor { id: number; email: string | null; ip: string | null; requestId: string | null }
export interface SwitchRequest { keys: readonly string[]; enabled: boolean; expected: readonly string[] | null; actor: SwitchActor; note: string | null }
export interface SwitchResult { matches: boolean; wouldChange: string[]; changed: string[] }

const parseList = (raw: unknown): string[] => {
  const v: unknown = JSON.parse(String(raw ?? "[]"));
  return Array.isArray(v) ? v.map(String) : [];
};

export async function setActionSwitches(db: WriteDb, req: SwitchRequest, nowText = new Date().toISOString().replace("T", " ").slice(0, 19)): Promise<SwitchResult> {
  const unknown = req.keys.find((k) => !SWITCH_KEYS.includes(k));
  if (unknown !== undefined) throw new Error(`Unknown AI action switch: ${unknown}`);
  if (!req.keys.length) return { matches: true, wouldChange: [], changed: [] };
  const keys = JSON.stringify([...new Set(req.keys)]);
  await db.prepare(SEED_SWITCHES_SQL).bind(keys).run();
  const row = await db
    .prepare(SET_SWITCHES_SQL)
    .bind(
      keys,
      req.enabled,
      JSON.stringify(req.expected ?? []),
      req.expected !== null,
      JSON.stringify({ value: req.enabled }),
      nowText,
      req.actor.id,
      req.actor.id,
      req.actor.email,
      ` set to ${req.enabled ? "on" : "off"}${req.note ? ` (${req.note})` : ""}`,
      req.enabled,
      req.note,
      req.actor.ip,
      req.actor.requestId,
    )
    .first<Record<string, unknown>>();
  return { matches: row?.ok === true, wouldChange: parseList(row?.would_change), changed: parseList(row?.changed) };
}

/* ---------- Change history ---------- */

/** The page asked for, a whole number from 1 to HISTORY_MAX_PAGE. */
export const historyPage = (raw: string | undefined | null): number => Math.min(HISTORY_MAX_PAGE, Math.max(1, Math.floor(Number(raw ?? 1)) || 1));

export const HISTORY_SQL = `SELECT a.id, a.created_at, COALESCE(NULLIF(u.name, ''), a.actor_email, '') AS who, a.entity_id, a.meta
  FROM audit_events a LEFT JOIN users u ON u.id = a.actor_id
  WHERE a.action = '${SWITCH_AUDIT_ACTION}' ORDER BY a.created_at DESC, a.id DESC LIMIT ? OFFSET ?`;
export const HISTORY_COUNT_SQL = `SELECT count(*) AS n FROM audit_events WHERE action = '${SWITCH_AUDIT_ACTION}'`;

export interface HistoryRow { id: number | string; created_at: string | Date; who: string | null; entity_id: string | null; meta: string | null }

/** One row of Change history. Rows from before this page carry only the new value: before is its opposite. */
export function historyChange(r: HistoryRow) {
  let meta: Record<string, unknown> = {};
  try {
    const v: unknown = JSON.parse(r.meta ?? "{}");
    if (v && typeof v === "object" && !Array.isArray(v)) meta = v as Record<string, unknown>;
  } catch {
    meta = {};
  }
  const key = String(r.entity_id ?? meta.key ?? "");
  const after = meta.value === true;
  return {
    id: String(r.id),
    at: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    by: r.who ?? "",
    key,
    name: switchName(key),
    before: typeof meta.before === "boolean" ? meta.before : !after,
    after,
    note: typeof meta.note === "string" ? meta.note : "",
  };
}

export async function readSwitchHistory(db: WriteDb, page: number) {
  const [rows, total] = await Promise.all([
    db.prepare(HISTORY_SQL).bind(HISTORY_PAGE_SIZE, (page - 1) * HISTORY_PAGE_SIZE).all<HistoryRow>(),
    db.prepare(HISTORY_COUNT_SQL).bind().first<{ n: number | string }>(),
  ]);
  return { page, pageSize: HISTORY_PAGE_SIZE, total: Number(total?.n ?? 0), changes: (rows.results ?? []).map(historyChange) };
}
