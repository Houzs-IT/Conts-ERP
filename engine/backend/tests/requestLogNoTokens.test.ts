// DC-13 (security audit, 15 Dec 2026): one-time tokens ride in some URL paths (reset, invite, survey, public share
// links), and the access log line and the Analytics Engine point carried the raw path, so anyone reading the logs held
// live links. Both now carry the matched route pattern, or the raw path with long segments masked. Synthetic tokens.
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loggablePath, requestLog } from "../src/middleware/requestLog";

const TOKEN = "zztestResetTokenAbcdefghijklmnopqrstuvwxyz0123";

function app() {
  const points: unknown[] = [];
  const a = new Hono();
  a.use("*", requestLog as never);
  const auth = new Hono();
  auth.get("/reset/:token", (c) => c.json({ ok: true }));
  a.route("/api/auth", auth);
  a.use("/api/private/*", async (c) => c.json({ error: "Unauthorized" }, 401));
  const env = { ERP_METRICS: { writeDataPoint: (p: unknown) => points.push(p) } };
  return { a, env, points };
}

afterEach(() => vi.restoreAllMocks());

describe("no token in the request log", () => {
  it("a matched route logs its pattern, never the token", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...v: unknown[]) => void lines.push(v.join(" ")));
    const { a, env, points } = app();
    const res = await a.request(`/api/auth/reset/${TOKEN}`, {}, env as never);
    expect(res.status).toBe(200);
    expect(lines.join("\n")).not.toContain(TOKEN);
    expect(lines.join("\n")).toContain("/api/auth/reset/:token");
    expect(JSON.stringify(points)).not.toContain(TOKEN);
  });

  it("a request stopped before any route matched masks long path segments", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...v: unknown[]) => void lines.push(v.join(" ")));
    const { a, env, points } = app();
    await a.request(`/api/private/share/${TOKEN}`, {}, env as never);
    await a.request(`/nothing/here/${TOKEN}`, {}, env as never);
    expect(lines.join("\n")).not.toContain(TOKEN);
    expect(JSON.stringify(points)).not.toContain(TOKEN);
    expect(lines.join("\n")).toContain("/api/private/share/:redacted");
  });

  it("short segments stay readable", () => {
    expect(loggablePath(undefined, "/api/users/42/brands")).toBe("/api/users/42/brands");
    expect(loggablePath("/api/users/:id", "/api/users/42")).toBe("/api/users/:id");
  });
});
