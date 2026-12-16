// DC-03 (security audit, 15 Dec 2026): engine password sign-in was limited only per email AND address, so guesses spread
// over many addresses never stopped, and the limiter trusted X-Forwarded-For, which the caller writes. Pinned through
// the real /api/auth router over an in-memory SQLite stand-in (the columns the route reads). Synthetic ZZTEST data only.
//   · 10 wrong passwords in a row, each from a different address, lock the account for 15 minutes; while locked even
//     the right password is refused, with the same answer as the per-address limit;
//   · the count is raised in the database (UPDATE ... RETURNING), so guesses sent in parallel each count;
//   · a right password before the lock clears the count; an unknown address never locks anything;
//   · the caller's address comes from Cloudflare (or the app's own proxy, proven), never from X-Forwarded-For.
import Database from "better-sqlite3";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import authRoutes, { LOGIN_LOCK_AFTER } from "../src/routes/auth";
import { hashPassword } from "../src/services/auth";
import { clientIp } from "../src/middleware/rateLimit";
import { clientIpFromProxy, clientIpProof, verifiedClientIp } from "../src/middleware/clientIpProof";

const EMAIL = "zztest.buyer@zztest.invalid";
const RIGHT = "ZZtest-Passw0rd!x";
const DDL = `
CREATE TABLE roles (id integer primary key, name text unique, description text, permissions text not null default '[]', is_system integer default 0, scope_to_pic integer default 0);
CREATE TABLE users (id integer primary key, email text unique not null, name text, password_hash text, role_id integer not null,
  status text not null default 'invited', status_reason text, invited_by integer, invited_at text, joined_at text, last_login_at text,
  department_id integer, position_id integer, manager_id integer, totp_enabled integer default 0, sso_source text,
  failed_login_count integer not null default 0, login_locked_until text);
CREATE TABLE sessions (token text primary key, user_id integer not null, expires_at text not null, origin text, renew_seconds integer, created_at text);
`;

let raw: Database.Database;
const DB = {
  prepare(sql: string) {
    const st = raw.prepare(sql);
    const exec = (v: unknown[]) => ({
      first: async () => (st.reader ? st.get(...(v as never[])) : (st.run(...(v as never[])), undefined)) ?? null,
      run: async () => {
        const r = st.run(...(v as never[]));
        return { success: true, meta: { changes: r.changes, last_row_id: Number(r.lastInsertRowid) } };
      },
      all: async () => ({ results: st.all(...(v as never[])) }),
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
const row = () => raw.prepare("SELECT failed_login_count, login_locked_until FROM users WHERE email = ?").get(EMAIL) as
  { failed_login_count: number; login_locked_until: string | null };

beforeEach(async () => {
  raw = new Database(":memory:");
  raw.exec(DDL);
  raw.prepare(`INSERT INTO roles (id, name, permissions) VALUES (1, 'ZZTEST', '["scm.view"]')`).run();
  raw.prepare("INSERT INTO users (email, name, role_id, status, password_hash) VALUES (?, 'ZZTEST Buyer', 1, 'active', ?)").run(EMAIL, await hashPassword(RIGHT));
});

describe("DC-03: a per-account lock on engine password sign-in", () => {
  it("ten wrong passwords from ten addresses lock the account, and the right password is refused while locked", async () => {
    for (let i = 0; i < LOGIN_LOCK_AFTER; i++) expect((await login("wrong-guess", `198.51.100.${i + 1}`)).status).toBe(401);
    expect(row().login_locked_until).not.toBeNull();
    const res = await login(RIGHT, "203.0.113.50");
    expect(res.status).toBe(429);
    expect(((await res.json()) as { token?: string }).token).toBeUndefined();
  });

  it("guesses sent in parallel each count", async () => {
    await Promise.all(Array.from({ length: LOGIN_LOCK_AFTER - 1 }, (_, i) => login("wrong-guess", `198.51.100.${i + 1}`)));
    expect(row().failed_login_count).toBe(LOGIN_LOCK_AFTER - 1);
  });

  it("the right password before the lock clears the count; the lock runs out", async () => {
    for (let i = 0; i < 3; i++) await login("wrong-guess", `198.51.100.${i + 1}`);
    expect((await login(RIGHT, "198.51.100.9")).status).toBe(200);
    expect(row()).toEqual({ failed_login_count: 0, login_locked_until: null });
    raw.prepare("UPDATE users SET login_locked_until = ? WHERE email = ?").run(new Date(Date.now() - 1000).toISOString(), EMAIL);
    expect((await login(RIGHT, "198.51.100.9")).status).toBe(200);
  });

  it("an unknown address never locks", async () => {
    for (let i = 0; i < LOGIN_LOCK_AFTER + 2; i++) {
      expect((await login("wrong-guess", `198.51.100.${i + 1}`, "zztest.nobody@zztest.invalid")).status).toBe(401);
    }
  });
});

describe("DC-03: the caller's address", () => {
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
    const ok = await probe().request("/ip", { headers: { "CF-Connecting-IP": "192.0.2.1", "X-Client-Ip": "198.51.100.77", "X-Client-Ip-Proof": good } }, { CLIENT_IP_PROOF_SECRET: SECRET } as never);
    expect(await ok.text()).toBe("198.51.100.77");
    const noSecret = await probe().request("/ip", { headers: { "CF-Connecting-IP": "192.0.2.1", "X-Client-Ip": "198.51.100.77", "X-Client-Ip-Proof": good } }, {} as never);
    expect(await noSecret.text()).toBe("192.0.2.1");
    expect(await verifiedClientIp(SECRET, "198.51.100.78", good, now)).toBeNull();
    expect(await verifiedClientIp(SECRET, "198.51.100.77", good, now + 120)).toBeNull();
    expect(await verifiedClientIp("zztest-another-secret-0123456789abcdef", "198.51.100.77", good, now)).toBeNull();
  });
});
