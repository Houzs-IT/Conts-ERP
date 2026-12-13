// Conts only (Dream Crafter AI Connector writes): the switches, on Settings > AI Connector. All default OFF: one per
// module (mcp.write.<module>) and one for the high tier (mcp.write.high); a high-tier action needs both. Same
// permission as the other Settings switches (settings.manage: management / admin). Every flip is audited.
//
//   GET   /api/settings/ai-connector   the switches with each module's counts
//   PATCH /api/settings/ai-connector   { "mcp.write.<module>": true|false, "mcp.write.high": true|false }
//
// Excluded from the AI connector's own catalog (rules.ts): an AI app can never turn its own switches on.
import { Hono } from "hono";
import type { Env } from "../../../types";
import { requirePermission } from "../../../middleware/auth";
import { audit } from "../../../services/audit";
import { setSetting } from "../../../services/email";
import { catalogCounts } from "../write/catalog";
import { DAILY_WRITE_LIMIT } from "../write/limits";
import { HIGH_SWITCH, moduleSwitch } from "../write/flow";
import { readSwitches } from "./adapter";
import { WRITE_CATALOG } from "./catalog.generated";
import { WRITE_MODULES } from "./modules";

const app = new Hono<{ Bindings: Env }>();

export const SWITCH_KEYS: readonly string[] = [HIGH_SWITCH, ...Object.keys(WRITE_MODULES).map(moduleSwitch)];

async function overview(env: Env) {
  const on = await readSwitches(env.DB);
  const counts = catalogCounts(WRITE_CATALOG).modules;
  return {
    high: { key: HIGH_SWITCH, label: "High-risk changes (money, deleting or cancelling, access, sending outside)", on: on.has(HIGH_SWITCH) },
    modules: Object.entries(WRITE_MODULES).map(([module, label]) => {
      const c = counts.find((x) => x.module === module);
      return { module, key: moduleSwitch(module), label, on: on.has(moduleSwitch(module)), normal: c?.normal ?? 0, high: c?.high ?? 0, excluded: c?.excluded ?? 0 };
    }),
    dailyLimits: DAILY_WRITE_LIMIT,
  };
}

app.get("/", requirePermission("settings.manage"), async (c) => c.json(await overview(c.env)));

app.patch("/", requirePermission("settings.manage"), async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => ({}) as Record<string, unknown>);
  const user = c.get("user");
  for (const [k, v] of Object.entries(body)) {
    if (!SWITCH_KEYS.includes(k) || typeof v !== "boolean") continue;
    await setSetting(c.env, k, { value: v }, user.id);
    await audit(c, { action: "settings.ai_connector_write", entityType: "app_setting", entityId: k, summary: `${k} set to ${v ? "on" : "off"}`, meta: { key: k, value: v } });
  }
  return c.json(await overview(c.env));
});

export default app;
