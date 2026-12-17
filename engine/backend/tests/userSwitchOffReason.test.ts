// DC-02 review (15 Dec 2026): an engine admin's switch-off must replace the "access ended in Property OS" reason,
// or the next Property OS sign-on reads it as "switch back on". Pinned through the real users router: the soft delete
// (DELETE /api/users/:id) and a PATCH to disabled write the status_reason with the status. The database client is a stand-in that records
// what the route writes; synthetic ZZTEST data only.
import { Hono } from "hono";
import { beforeEach, describe, expect, it, vi } from "vitest";

const writes = vi.hoisted(() => [] as Array<Record<string, unknown>>);

vi.mock("../src/db/client", () => {
  /** A drizzle-shaped chain: every select answers the one ZZTEST member, every update records its `set`. */
  const chain = (result: unknown): any =>
    new Proxy(() => undefined, {
      get: (_t, prop) => (prop === "then" ? (ok: (v: unknown) => void) => ok(result) : () => chain(result)),
      apply: () => chain(result),
    });
  const member = [{ id: 22, email: "zztest.member@zztest.invalid", status: "active", role_name: "ZZTEST Staff" }];
  return {
    getDb: () => ({
      select: () => chain(member),
      delete: () => chain({ count: 1 }),
      update: () => ({
        set: (v: Record<string, unknown>) => {
          writes.push(v);
          return chain({ count: 1 });
        },
      }),
    }),
  };
});
vi.mock("../src/services/sessionCache", async (orig) => ({ ...(await orig<object>()), bustUserSessions: async () => undefined }));
vi.mock("../src/services/configCache", async (orig) => ({ ...(await orig<object>()), bustBannerForUser: async () => undefined }));
vi.mock("../src/services/audit", async (orig) => ({ ...(await orig<object>()), audit: async () => undefined }));
vi.mock("../src/lib/mail-provision", async (orig) => ({ ...(await orig<object>()), closePersonalMailOnDisable: async () => undefined }));

import usersRoutes from "../src/routes/users";

const ADMIN = { id: 1, name: "ZZTEST Admin", email: "zztest.admin@zztest.invalid", permissions: ["*"], permissions_set: new Set(["*"]), page_access: {} };

function call(path: string, init: RequestInit) {
  const outer = new Hono<any>();
  outer.use("*", async (c: any, next: any) => {
    c.set("user", ADMIN);
    await next();
  });
  outer.route("/", usersRoutes);
  return outer.request(path, init, { DB: {} } as any);
}

beforeEach(() => {
  writes.length = 0;
});

describe("an engine admin's switch-off replaces Property OS's reason", () => {
  it("the soft delete writes a blank reason with the disabled status", async () => {
    const res = await call("/22", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, action: "disabled" });
    expect(writes).toContainEqual({ status: "disabled", status_reason: null });
  });

  it("disabling with PATCH and no reason writes a blank reason too", async () => {
    const res = await call("/22", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "disabled" }) });
    expect(res.status).toBe(200);
    expect(writes).toContainEqual(expect.objectContaining({ status: "disabled", status_reason: null }));
  });
});
