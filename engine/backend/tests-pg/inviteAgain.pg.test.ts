import postgres, { type Sql } from "postgres";
import { Hono } from "hono";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { d1Compat } from "../src/db/d1-compat";
import users from "../src/routes/users";
import auth from "../src/routes/auth";
import { storedTokenKey } from "../src/services/token-hash";
import { assertDisposableTestDatabase } from "./lib/doc-no-fixture";

/* Inviting by email against real Postgres: inviting someone again never adds to their role or companies, and an
   invitation link is kept as a fingerprint and replied only when it could not be emailed. SKIPPED without
   TEST_DATABASE_URL (a throwaway houzs_test built from every file in migrations-pg). */

// The app's own client asks for TLS; the throwaway cluster has none.
const shared = vi.hoisted(() => ({ sql: null as unknown }));
vi.mock("../src/db/pg", async (real) => ({ ...(await real<typeof import("../src/db/pg")>()), getSql: () => shared.sql }));

const url = process.env.TEST_DATABASE_URL ?? "";
const describePg = url ? describe : describe.skip;
let sql: Sql;
let app: Hono;
const run = Math.random().toString(36).slice(2, 8);
let env: Record<string, unknown>;

describePg("POST /api/users/invite", () => {
  let small = 0;
  let big = 0;
  let manager = 0;
  let me: { id: number; permissions: string[] };

  const role = async (name: string, permissions: string[]) =>
    (await sql`INSERT INTO public.roles (name, description, permissions, is_system, scope_to_pic, created_at) VALUES (${`${name} ${run}`}, 'test', ${JSON.stringify(permissions)}, 0, 0, now()::text) RETURNING id`)[0]!.id as number;
  const person = async (email: string, roleId: number, status: string, joined: string | null) =>
    (await sql`INSERT INTO public.users (email, name, role_id, status, joined_at) VALUES (${email}, 'ZZ', ${roleId}, ${status}, ${joined}) RETURNING id`)[0]!.id as number;
  const call = async (path: string, body?: unknown) => {
    const res = await app.request(`https://test.local${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }, env, { waitUntil: () => {}, passThroughOnException: () => {} } as never);
    return { status: res.status, body: (await res.json()) as Record<string, any> };
  };

  beforeAll(async () => {
    assertDisposableTestDatabase(url);
    sql = postgres(url, { max: 4, onnotice: () => {} });
    shared.sql = postgres(url, { max: 1, onnotice: () => {} });
    env = { DATABASE_URL: url, DB: d1Compat(() => sql), PUBLIC_APP_URL: "https://test.local" };
    await sql`INSERT INTO public.companies (id, code, name) VALUES (2, 'SECOND', 'Second') ON CONFLICT DO NOTHING`;
    small = await role("Small", ["users.read"]);
    big = await role("Big", ["users.read", "users.manage"]);
    manager = await role("Manager", ["users.read", "users.manage"]);
    me = { id: await person(`boss-${run}@test.local`, manager, "active", "2026-01-01"), permissions: ["users.read", "users.manage"] };
    const outer = new Hono();
    outer.use("/api/users/*", async (c, next) => {
      c.set("user" as never, { ...me, name: "Boss", email: `boss-${run}@test.local`, permissions_set: new Set(me.permissions), page_access: {} } as never);
      c.set("companyId" as never, 1 as never);
      c.set("allowedCompanyIds" as never, [1, 2] as never);
      c.set("companies" as never, [{ id: 1 }, { id: 2 }] as never);
      await next();
    });
    outer.route("/api/users", users as never);
    outer.route("/api/auth", auth as never);
    app = outer;
  });
  afterAll(async () => {
    await sql?.end();
  });

  test("someone switched off keeps their role and companies when invited again", async () => {
    const email = `back-${run}@test.local`;
    const id = await person(email, small, "disabled", "2026-01-01");
    await sql`INSERT INTO public.user_companies (user_id, company_id) VALUES (${id}, 2)`;

    const up = await call("/api/users/invite", { email, role_id: big });
    expect(up.status).toBe(409);
    expect(up.body.error).toContain("already has an account with the role");
    const wider = await call("/api/users/invite", { email, role_id: small, company_ids: [1, 2] });
    expect(wider.status).toBe(409);
    expect((await sql`SELECT role_id, status FROM public.users WHERE id = ${id}`)[0]).toMatchObject({ role_id: small, status: "disabled" });

    const same = await call("/api/users/invite", { email, role_id: small });
    expect(same.status).toBe(200);
    const kept = await sql`SELECT company_id FROM public.user_companies WHERE user_id = ${id}`;
    expect(kept.map((r) => Number(r.company_id))).toEqual([2]);
  });

  test("a role with rights the inviter lacks is refused; an owner may give it", async () => {
    const wide = await role("Wide", ["users.read", "users.manage", "projects.write"]);
    const refused = await call("/api/users/invite", { email: `new-${run}@test.local`, role_id: wide });
    expect(refused.status).toBe(403);
    me = { ...me, permissions: ["*"] };
    const owner = await call("/api/users/invite", { email: `new-${run}@test.local`, role_id: wide });
    expect(owner.status).toBe(200);
    me = { ...me, permissions: ["users.read", "users.manage"] };
  });

  test("the link is replied when the email did not go, is stored as a fingerprint, and Resend makes a new one", async () => {
    const email = `link-${run}@test.local`;
    const first = await call("/api/users/invite", { email, role_id: small });
    expect(first.body.email_sent).toBe(false);
    expect(first.body.token).toBeUndefined();
    const token = String(first.body.invite_url).split("/invite/")[1]!;
    const [row] = await sql`SELECT id, token FROM public.invitations WHERE email = ${email}`;
    expect(row!.token).toBe(await storedTokenKey(token));
    expect((await call(`/api/auth/invite/${token}`)).status).toBe(200);
    expect((await call(`/api/auth/invite/${encodeURIComponent(row!.token)}`)).status).toBe(404);

    const list = await call("/api/users/invitations");
    expect(JSON.stringify(list.body)).not.toMatch(/token|invite_url|h1:/);

    const again = await call(`/api/users/invitations/${row!.id}/resend`, {});
    const fresh = String(again.body.invite_url).split("/invite/")[1]!;
    expect(fresh).not.toBe(token);
    expect((await call(`/api/auth/invite/${fresh}`)).status).toBe(200);
    expect((await call(`/api/auth/invite/${token}`)).status).toBe(404);
  });
});
