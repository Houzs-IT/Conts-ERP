// DC-04 (security audit, 15 Dec 2026): the accounting router (petty cash and payment requests included), the commission
// payouts and voids, and the staff claims routes wrote no audit rows. auditWrites() now writes one per successful write,
// with the actor, route, ids and the body with secret-looking fields masked. Pinned on a small app and by checking the
// three routers mount it. Synthetic values only.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { auditWrites } from "../src/middleware/auditWrites";

type Row = unknown[];
function harness() {
  const rows: Row[] = [];
  const DB = { prepare: () => ({ bind: (...v: unknown[]) => ({ run: async () => { rows.push(v); return { success: true, meta: {} }; } }) }) };
  const app = new Hono();
  app.use("*", async (c, next) => { c.set("user" as never, { id: 7, email: "zztest.finance@zztest.invalid" } as never); await next(); });
  app.use("*", auditWrites("accounting") as never);
  app.post("/payouts/:id/void", async (c) => { await c.req.json(); return c.json({ ok: true }); });
  app.post("/refused", (c) => c.json({ error: "no" }, 403));
  app.get("/list", (c) => c.json([]));
  return { app, rows, env: { DB } as never };
}

describe("DC-04: a successful write leaves an audit row", () => {
  it("records actor, route, id and the masked body", async () => {
    const { app, rows, env } = harness();
    const res = await app.request("/payouts/42/void", {
      method: "POST",
      headers: { "content-type": "application/json", "CF-Connecting-IP": "198.51.100.3" },
      body: JSON.stringify({ reason: "ZZTEST duplicate", password: "zztest-should-not-be-kept" }),
    }, env);
    expect(res.status).toBe(200);
    expect(rows).toHaveLength(1);
    const [actorId, actorEmail, action, entityType, entityId, summary, meta] = rows[0] as string[];
    expect([actorId, actorEmail, action, entityType, entityId]).toEqual([7, "zztest.finance@zztest.invalid", "accounting.post", "accounting", "42"]);
    expect(summary).toBe("POST /payouts/:id/void");
    expect(meta).toContain("ZZTEST duplicate");
    expect(meta).not.toContain("zztest-should-not-be-kept");
  });

  it("refused writes and reads leave none", async () => {
    const { app, rows, env } = harness();
    await app.request("/refused", { method: "POST" }, env);
    await app.request("/list", {}, env);
    expect(rows).toHaveLength(0);
  });

  it("the accounting, commission and claims routers mount it", () => {
    const src = (p: string) => readFileSync(resolve(__dirname, "../src", p), "utf8");
    expect(src("scm/routes/accounting.ts")).toContain("accounting.use('*', auditWrites('accounting'))");
    expect(src("scm/routes/renovation-commission.ts")).toContain("renovationCommission.use('*', auditWrites('commission'))");
    expect(src("conts/my-claims-routes.ts")).toContain("auditWrites('claims')");
  });
});
