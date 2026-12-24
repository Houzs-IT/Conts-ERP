// Conts only (Dream Crafter AI Connector writes), security review round 2 item A: the in-app approval of high-tier
// changes. An AI app can only SEND a high-tier change for approval; it runs when the person who proposed it clicks
// Approve here, in their own signed-in session (frontend src/pages/AiActions.tsx). The framework (../write/flow.ts
// listAwaitingApprovals / approveInApp / rejectInApp) does the checks; this file is the engine's door to it.
//
//   GET  /api/ai-actions               the person's changes waiting for approval (expired ones shown as expired)
//   POST /api/ai-actions/:id/approve   runs the ONE call as the person through the app's own route (claimed once)
//   POST /api/ai-actions/:id/reject    drops it; nothing runs
//
// Never through the AI connector: a connector token is refused here outright, and the path is on the connector's
// blocked list (../access.ts), so an AI app can neither list nor approve.
import { Hono, type Context } from "hono";
import type { Env } from "../../../types";
import type { AuthUser } from "../../../services/auth";
import { MCP_TOKEN_PREFIX } from "../store";
import { approveInApp, listAwaitingApprovals, rejectInApp } from "../write/flow";
import type { ReadResult } from "../write/types";
import { readThrough } from "../routes";
import { sameCaller } from "../inprocess";
import { contsWriteAdapter, personOf } from "./adapter";

type HonoEnv = { Bindings: Env; Variables: { user: AuthUser } };
const app = new Hono<HonoEnv>();

/** The read at approval, as the person. It sends the same query the proposal's read sent (a read by ?supplierId=):
 *  dropping it read something else, so every such proposal looked stale (second review of #1776, item 3). */
export function sessionRead(get: (target: string) => Promise<Response>, user: AuthUser) {
  return async (path: string, query?: Readonly<Record<string, string>>): Promise<ReadResult> => {
    const v = await readThrough(get, async () => user, path, query);
    return v.ok ? { ok: true, status: v.status, value: v.value } : { ok: false, status: v.status, message: v.message };
  };
}

function sessionAdapter(c: Context<HonoEnv>) {
  // The person's own session headers only: a connector token never reaches here (refused below).
  const call = sameCaller(c as unknown as Context<{ Bindings: Env }>);
  const user = c.get("user");
  return contsWriteAdapter({
    env: c.env,
    read: sessionRead((target) => call("GET", target, null), user),
    write: (method, path, body) => call(method, path, body),
  });
}

app.use("*", async (c, next) => {
  const auth = c.req.header("authorization") ?? "";
  if (auth.toLowerCase().startsWith(`bearer ${MCP_TOKEN_PREFIX}`)) {
    return c.json({ error: "AI changes are approved only by the person in Dream Crafter ERP itself, never through the AI connector." }, 403);
  }
  await next();
});

app.get("/", async (c) => {
  const items = await listAwaitingApprovals(sessionAdapter(c), personOf(c.get("user")));
  return c.json({ items });
});

app.post("/:id/approve", async (c) => {
  const r = await approveInApp(sessionAdapter(c), personOf(c.get("user")), c.req.param("id"));
  return c.json(r.value, r.ok ? 200 : (r.status as 400));
});

app.post("/:id/reject", async (c) => {
  const r = await rejectInApp(sessionAdapter(c), personOf(c.get("user")), c.req.param("id"));
  return c.json(r.value, r.ok ? 200 : (r.status as 400));
});

export default app;
