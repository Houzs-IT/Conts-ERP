// The log row the money routes leave: one per successful write, with who and what, and none for a read, a refusal or a
// route that already writes its own. Synthetic ZZTEST data only.
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { auditWrites } from "../src/middleware/auditWrites";

let rows: unknown[][] = [];
const DB = {
  prepare: (sql: string) => ({
    bind: (...v: unknown[]) => ({
      run: async () => {
        if (sql.includes("audit_events")) rows.push(v);
        return { success: true };
      },
    }),
  }),
};

function app(vars: Record<string, unknown>) {
  const router = new Hono<any>();
  router.use("*", async (c, next) => {
    for (const [k, v] of Object.entries(vars)) c.set(k, v);
    await next();
  });
  router.post("/payment-requests/:id/reject", (c) => c.json({ ok: true }));
  router.post("/payment-requests/:id/voucher", (c) => c.json({ ok: true }, 201));
  router.put("/staff-bank/:userId", (c) => c.json({ ok: true }));
  router.post("/payouts/:id/void", (c) => c.json({ error: "no" }, 409));
  router.get("/payment-requests", (c) => c.json({ requests: [] }));
  const root = new Hono<any>();
  root.use("/accounting/*", auditWrites("accounting") as never);
  root.route("/accounting", router);
  return root;
}
const send = (a: Hono<any>, method: string, path: string, body?: unknown) =>
  a.request(
    `/accounting${path}`,
    { method, headers: body ? { "content-type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined },
    { DB } as never,
  );
const PERSON = {
  user: { id: "00000000-0000-0000-0000-000000000001", email: "" },
  houzsUser: { id: 7, email: "zztest.finance@zztest.invalid" },
};
const META = 6;

beforeEach(() => {
  rows = [];
});

describe("money writes leave a log row", () => {
  it("records the person, the route, its id and the body", async () => {
    expect((await send(app(PERSON), "POST", "/payment-requests/abc/reject", { reason: "ZZTEST" })).status).toBe(200);
    expect(rows).toHaveLength(1);
    const [actorId, actorEmail, action, , entityId, summary] = rows[0];
    expect([actorId, actorEmail, action, entityId]).toEqual([7, "zztest.finance@zztest.invalid", "accounting.post", "abc"]);
    expect(summary).toBe("POST /accounting/payment-requests/:id/reject");
    expect(JSON.parse(String(rows[0][META])).body).toEqual({ reason: "ZZTEST" });
  });

  it("masks account numbers", async () => {
    await send(app(PERSON), "PUT", "/staff-bank/9", { bank: "ZZTEST", accountNo: "123456789" });
    expect(String(rows[0][META])).not.toContain("123456789");
  });

  it("names a forwarded staff claim by the staff email", async () => {
    await send(app({ staff: { userId: "u-1", email: "zztest.field@zztest.invalid" } }), "POST", "/payment-requests/abc/reject");
    expect(rows[0].slice(0, 2)).toEqual([null, "zztest.field@zztest.invalid"]);
  });

  it("writes nothing for a read, a refusal, or a route that writes its own row", async () => {
    await send(app(PERSON), "GET", "/payment-requests");
    await send(app(PERSON), "POST", "/payouts/1/void");
    await send(app(PERSON), "POST", "/payment-requests/abc/voucher", {});
    expect(rows).toHaveLength(0);
  });

  it("is on the accounting, commission and staff claim routes", () => {
    const src = (f: string) => readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
    expect(src("scm/index.ts")).toContain('scm.use("/accounting/*", auditWrites("accounting"));');
    expect(src("scm/routes/renovation-commission.ts")).toContain("renovationCommission.use('*', auditWrites('commission'));");
    expect(src("conts/my-claims-routes.ts")).toContain("r.use('*', auditWrites('claims')");
  });
});
