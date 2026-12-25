// Ten wrong passwords in a row lock a supply chain account for 15 minutes, whatever address they come from, and the
// caller's address is never taken from a header the caller writes. Through the real /api/auth router over an in-memory
// SQLite stand-in (the columns the route reads). Synthetic ZZTEST data only.
import Database from "better-sqlite3";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import authRoutes from "../src/routes/auth";
import { hashPassword } from "../src/services/auth";
import { LOGIN_LOCK_AFTER, clearLoginLock } from "../src/services/login-lock";
import { clientIp } from "../src/middleware/rateLimit";
import { clientIpFromProxy, clientIpProof, verifiedClientIp } from "../src/middleware/clientIpProof";

const EMAIL = "zztest.buyer@zztest.invalid";
const RIGHT = "ZZtest-Passw0rd!x";
const COUNT_COLUMNS = ", failed_login_count integer not null default 0, login_locked_until text";
const ddl = (counted: boolean) => `
CREATE TABLE roles (id integer primary key, name text unique, description text, permissions text not null default '[]', is_system integer default 0, scope_to_pic integer default 0);
CREATE TABLE users (id integer primary key, email text unique not null, name text, password_hash text, role_id integer not null,
  status text not null default 'invited', status_reason text, invited_by integer, invited_at text, joined_at text, last_login_at text,
  department_id integer, position_id integer, manager_id integer, totp_enabled integer default 0, sso_source text${counted ? COUNT_COLUMNS : ""});
CREATE TABLE sessions (token text primary key, user_id integer not null, expires_at text not null, origin text, renew_seconds integer, created_at text);
CREATE TABLE password_resets (id integer primary key, user_id integer, token text, requested_by integer, expires_at text, consumed_at text, created_at text);
CREATE TABLE mcp_tokens (id integer primary key, user_id integer, revoked_at text);
`;

let raw: Database.Database;
const DB = {
  prepare(sql: string) {
    const exec = (v: unknown[]) => ({
      first: async () => {
        const st = raw.prepare(sql);
        return (st.reader ? st.get(...(v as never[])) : (st.run(...(v as never[])), undefined)) ?? null;
      },
      run: async () => {
        const r = raw.prepare(sql).run(...(v as never[]));
        return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
      },
      all: async () => ({ results: raw.prepare(sql).all(...(v as never[])) }),
    });
    return { ...exec([]), bind: (...v: unknown[]) => exec(v) };
  },
};
const env = { DB } as never;

const login = (password: string, ip: string, email = EMAIL) =>
  authRoutes.request("/login", {
    method: "POST",
    headers: { "content-type": "application/json", "CF-Connecting-IP": ip },
    body: JSON.stringify({ email, password }),
  }, env);
const wrong = (i: number) => login("wrong-guess", `198.51.100.${i + 1}`);
const row = () => raw.prepare("SELECT failed_login_count, login_locked_until FROM users WHERE email = ?").get(EMAIL) as
  { failed_login_count: number; login_locked_until: string | null };

async function seed(counted = true) {
  raw = new Database(":memory:");
  raw.exec(ddl(counted));
  raw.prepare(`INSERT INTO roles (id, name, permissions) VALUES (1, 'ZZTEST', '["scm.view"]')`).run();
  raw.prepare("INSERT INTO users (email, name, role_id, status, password_hash) VALUES (?, 'ZZTEST Buyer', 1, 'active', ?)").run(EMAIL, await hashPassword(RIGHT));
}
beforeEach(() => seed());

describe("the per-account lock on password sign-in", () => {
  it("ten wrong passwords from ten addresses lock the account, and the right password waits", async () => {
    for (let i = 0; i < LOGIN_LOCK_AFTER; i++) expect((await wrong(i)).status).toBe(401);
    expect(row().login_locked_until).not.toBeNull();
    const res = await login(RIGHT, "203.0.113.50");
    expect(res.status).toBe(429);
    const body = (await res.json()) as { token?: string; error: string };
    expect(body.token).toBeUndefined();
    expect(body.error).toBe("Too many attempts. Please wait a few minutes and try again.");
  });

  it("tries sent together are each counted, and no more than ten are looked at", async () => {
    const all = await Promise.all(Array.from({ length: LOGIN_LOCK_AFTER + 5 }, (_, i) => wrong(i)));
    expect(all.filter((r) => r.status === 401)).toHaveLength(LOGIN_LOCK_AFTER);
    expect(all.filter((r) => r.status === 429)).toHaveLength(5);
  });

  it("the tenth try may still be the right one", async () => {
    for (let i = 0; i < LOGIN_LOCK_AFTER - 1; i++) await wrong(i);
    expect((await login(RIGHT, "198.51.100.200")).status).toBe(200);
    expect(row()).toEqual({ failed_login_count: 0, login_locked_until: null });
  });

  it("a lock that has run out starts the count again", async () => {
    raw.prepare("UPDATE users SET failed_login_count = 10, login_locked_until = ?").run(new Date(Date.now() - 1000).toISOString());
    expect((await wrong(0)).status).toBe(401);
    expect(row()).toEqual({ failed_login_count: 1, login_locked_until: null });
  });

  it("clearing the lock opens the account again", async () => {
    for (let i = 0; i < LOGIN_LOCK_AFTER; i++) await wrong(i);
    await clearLoginLock(env, 1);
    expect((await login(RIGHT, "198.51.100.9")).status).toBe(200);
  });

  it("a password set from a reset link opens a locked account", async () => {
    for (let i = 0; i < LOGIN_LOCK_AFTER; i++) await wrong(i);
    raw.prepare("INSERT INTO password_resets (user_id, token, expires_at) VALUES (1, 'zztestResetToken0123456789', ?)").run(new Date(Date.now() + 3_600_000).toISOString());
    const reset = await authRoutes.request("/reset/zztestResetToken0123456789", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "ZZtest-Passw0rd!x-2" }),
    }, env);
    expect(reset.status).toBe(200);
    expect((await login("ZZtest-Passw0rd!x-2", "198.51.100.9")).status).toBe(200);
  });

  it("before the database change has arrived, people sign in as before", async () => {
    await seed(false);
    expect((await wrong(0)).status).toBe(401);
    expect((await login(RIGHT, "198.51.100.9")).status).toBe(200);
  });
});

describe("the caller's address", () => {
  const probe = () => {
    const app = new Hono();
    app.use("*", clientIpFromProxy as never);
    app.get("/ip", (c) => c.text(clientIp(c as never)));
    return app;
  };
  const SECRET = "zztest-client-ip-proof-secret-0123456789";

  it("never comes from X-Forwarded-For", async () => {
    const res = await probe().request("/ip", { headers: { "X-Forwarded-For": "203.0.113.7" } }, {} as never);
    expect(await res.text()).toBe("unknown");
    const edge = await probe().request("/ip", { headers: { "X-Forwarded-For": "203.0.113.7", "CF-Connecting-IP": "198.51.100.2" } }, {} as never);
    expect(await edge.text()).toBe("198.51.100.2");
  });

  it("comes from the app's own proxy only with a valid, fresh proof", async () => {
    const now = Math.floor(Date.now() / 1000);
    const good = await clientIpProof(SECRET, "198.51.100.77", now);
    const headers = { "CF-Connecting-IP": "192.0.2.1", "X-Client-Ip": "198.51.100.77", "X-Client-Ip-Proof": good };
    expect(await (await probe().request("/ip", { headers }, { CLIENT_IP_PROOF_SECRET: SECRET } as never)).text()).toBe("198.51.100.77");
    expect(await (await probe().request("/ip", { headers }, {} as never)).text()).toBe("192.0.2.1");
    expect(await verifiedClientIp(SECRET, "198.51.100.78", good, now)).toBeNull();
    expect(await verifiedClientIp(SECRET, "198.51.100.77", good, now + 120)).toBeNull();
    expect(await verifiedClientIp("zztest-another-secret-0123456789abcdef", "198.51.100.77", good, now)).toBeNull();
  });
});
