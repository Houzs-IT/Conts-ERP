// DC-11 (security audit, 15 Dec 2026): DASHBOARD_API_KEY and CONNECT_SERVICE_TOKEN each signed in as user 0 with "*".
// Nothing on Conts calls the engine with them, so they now open nothing unless SERVICE_KEYS_ENABLED = "true".
// Through the real auth middleware on a small app. Synthetic key values only.
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { auth as authMiddleware, isServiceKey } from "../src/middleware/auth";

const KEYS = { DASHBOARD_API_KEY: "zztest-dashboard-key-0123456789", CONNECT_SERVICE_TOKEN: "zztest-connect-token-0123456789" };
// No session row matches anything: a key that is not honoured falls through to the session lookup and finds nobody.
const noRows = { first: async () => null, all: async () => ({ results: [] }), run: async () => ({ success: true, meta: {} }) };
const NO_SESSIONS = { prepare: () => ({ ...noRows, bind: () => noRows }) };
const app = new Hono();
app.use("*", authMiddleware as never);
app.get("/who", (c) => c.json({ id: (c.get("user" as never) as { id: number }).id }));
const call = (token: string, env: Record<string, unknown>) =>
  app.request("/who", { headers: { Authorization: `Bearer ${token}` } }, { ...env, DB: NO_SESSIONS } as never);

describe("DC-11: the static service keys are off unless switched on", () => {
  it("without the switch neither key signs in", async () => {
    expect(isServiceKey(KEYS, KEYS.DASHBOARD_API_KEY)).toBe(false);
    expect(isServiceKey(KEYS, KEYS.CONNECT_SERVICE_TOKEN)).toBe(false);
    expect((await call(KEYS.DASHBOARD_API_KEY, KEYS)).status).toBe(401);
    expect((await call(KEYS.CONNECT_SERVICE_TOKEN, KEYS)).status).toBe(401);
  });

  it("with SERVICE_KEYS_ENABLED=true they do, and a wrong value still does not", async () => {
    const on = { ...KEYS, SERVICE_KEYS_ENABLED: "true" };
    expect(isServiceKey(on, KEYS.DASHBOARD_API_KEY)).toBe(true);
    expect(isServiceKey(on, "zztest-not-the-key")).toBe(false);
    expect(isServiceKey({ SERVICE_KEYS_ENABLED: "true" }, "")).toBe(false);
    const res = await call(KEYS.CONNECT_SERVICE_TOKEN, on);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: 0 });
  });
});
