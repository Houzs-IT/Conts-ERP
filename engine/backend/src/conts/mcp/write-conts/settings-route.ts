// Conts only (Dream Crafter AI Connector writes): the switches, on Settings > AI Connector (one page layout for every
// system, owner 14 Dec 2026). All default OFF: the main "Allow AI actions" (mcp.write.enabled), one per module
// (mcp.write.<module>) and one for the high tier (mcp.write.high); a write needs the main one and its module's, a
// high-tier write the high one too. Same permission as the other Settings switches (settings.manage: management /
// admin). Every change writes its audit row in the same SQL statement as the switch (./switches.ts).
//
//   GET   /api/settings/ai-connector                       the page's switches: { actions, high, modules, dailyLimits }
//   PATCH /api/settings/ai-connector                       { "mcp.write.<module>" | "mcp.write.high" | "mcp.write.enabled": true|false }
//   POST  /api/settings/ai-connector/all                   { enabled, expected }: Turn all on / Turn all off, all or none, 409
//                                                          when the switches it would change are not exactly `expected`
//   GET   /api/settings/ai-connector/switch-history?page=  Change history, newest first, 25 a page
//
// Only from the app's own page (same origin) and never through the AI connector: a connector token, its in-process
// headers or a write permit are refused here, and the whole prefix is excluded from the connector's catalog (rules.ts).
import { Hono, type Context } from "hono";
import type { Env } from "../../../types";
import type { AuthUser } from "../../../services/auth";
import { requirePermission } from "../../../middleware/auth";
import { clientIp } from "../../../middleware/rateLimit";
import { catalogCounts } from "../write/catalog";
import { DAILY_WRITE_LIMIT } from "../write/limits";
import { HIGH_SWITCH, moduleSwitch } from "../write/flow";
import { MCP_PERMIT_HEADER } from "../write/permit";
import type { WriteDb } from "../write/types";
import { MCP_INNER_HEADER } from "../inner";
import { MCP_TOKEN_PREFIX } from "../store";
import { readSwitches } from "./adapter";
import { WRITE_CATALOG } from "./catalog.generated";
import { WRITE_MODULES } from "./modules";
import { STALE_MESSAGE, SWITCH_KEYS, actionsState, historyPage, readSwitchHistory, setActionSwitches, type SwitchActor } from "./switches";

type HonoEnv = { Bindings: Env; Variables: { user: AuthUser; requestId?: string } };
const app = new Hono<HonoEnv>();

const dbOf = (env: Env) => env.DB as unknown as WriteDb;

async function overview(env: Env) {
  const on = await readSwitches(env.DB);
  const counts = catalogCounts(WRITE_CATALOG).modules;
  return {
    actions: actionsState(on),
    high: { key: HIGH_SWITCH, label: "High-risk changes (money, deleting or cancelling, access, sending outside)", on: on.has(HIGH_SWITCH) },
    modules: Object.entries(WRITE_MODULES).map(([module, label]) => {
      const c = counts.find((x) => x.module === module);
      return { module, key: moduleSwitch(module), label, on: on.has(moduleSwitch(module)), normal: c?.normal ?? 0, high: c?.high ?? 0, excluded: c?.excluded ?? 0 };
    }),
    dailyLimits: DAILY_WRITE_LIMIT,
  };
}

/** The AI never switches its own actions on, or reads who did: a connector token, the connector's in-process header
 *  or a write permit is refused. */
export function refuseConnector(header: (name: string) => string | undefined): string | null {
  const auth = (header("authorization") ?? "").trim().toLowerCase();
  if (auth.startsWith(`bearer ${MCP_TOKEN_PREFIX}`) || header(MCP_INNER_HEADER) || header(MCP_PERMIT_HEADER)) {
    return "AI action switches can only be changed on the AI Connector page, never through the AI.";
  }
  return null;
}

/** Admin changes only from the app's own page: Sec-Fetch-Site when the browser sends it (it survives the dev proxy),
 *  else an Origin that is this host. A request with neither is refused. */
export function refuseOtherOrigin(method: string, url: string, header: (name: string) => string | undefined): string | null {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  const site = header("sec-fetch-site");
  const own = site ? site === "same-origin" : header("origin") === new URL(url).origin;
  return own ? null : "AI action switches can only be changed on the app's own AI Connector page.";
}

app.use("*", async (c, next) => {
  const header = (n: string) => c.req.header(n);
  const refused = refuseConnector(header) ?? refuseOtherOrigin(c.req.method, c.req.url, header);
  if (refused) return c.json({ error: refused }, 403);
  await next();
});

const actorOf = (c: Context<HonoEnv>): SwitchActor => {
  const user = c.get("user");
  return { id: user.id, email: user.email, ip: clientIp(c as unknown as Context<{ Bindings: Env }>) || null, requestId: c.get("requestId") ?? null };
};

app.get("/", requirePermission("settings.manage"), async (c) => c.json(await overview(c.env)));

app.patch("/", requirePermission("settings.manage"), async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const entries = Object.entries(body).filter(([k, v]) => SWITCH_KEYS.includes(k) && typeof v === "boolean") as [string, boolean][];
  // One statement: the switches and their audit rows commit together; one already in place writes nothing. A body
  // that turns some switches on and others off is refused, so a PATCH is never half applied.
  const values = new Set(entries.map(([, v]) => v));
  if (values.size > 1) return c.json({ error: "mixed_switches", message: "Turn switches on and off in separate requests." }, 400);
  const keys = entries.map(([k]) => k);
  if (keys.length) await setActionSwitches(dbOf(c.env), { keys, enabled: entries[0][1], expected: null, actor: actorOf(c), note: null });
  return c.json(await overview(c.env));
});

const asKeyList = (v: unknown): string[] | null => (Array.isArray(v) && v.every((k) => typeof k === "string") ? (v as string[]) : null);

// Every switch on the page (main, each module, high-risk) in one statement, and only if the switches it would change
// are exactly the ones the admin was shown (expected). The person's yes, their own permissions, Approve for high-risk
// actions and the daily limits are untouched.
app.post("/all", requirePermission("settings.manage"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { enabled?: unknown; expected?: unknown };
  const expected = asKeyList(body.expected);
  if (typeof body.enabled !== "boolean" || !expected) return c.json({ error: "Say enabled (true or false) and expected, the switches you were shown." }, 400);
  const outcome = await setActionSwitches(dbOf(c.env), { keys: SWITCH_KEYS, enabled: body.enabled, expected, actor: actorOf(c), note: body.enabled ? "Turn all on" : "Turn all off" });
  if (!outcome.matches) {
    return c.json({ error: STALE_MESSAGE, code: "switches_changed", wouldChange: outcome.wouldChange, ...(await overview(c.env)) }, 409);
  }
  return c.json({ ok: true, changed: outcome.changed, ...(await overview(c.env)) });
});

app.get("/switch-history", requirePermission("settings.manage"), async (c) => c.json(await readSwitchHistory(dbOf(c.env), historyPage(c.req.query("page")))));

export default app;
