// DC-08 (security audit, 15 Dec 2026), reset links: the engine kept the reset token itself in password_resets, so a
// database or backup reader could use any open link. It keeps only its hash now; the link in the email still carries
// the token. Through the real /api/auth router over an in-memory SQLite stand-in. Synthetic ZZTEST data only.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as string[]);
vi.mock("../src/services/email", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/services/email")>();
  return {
    ...real,
    sendEmail: async (_env: unknown, opts: { html: string }) => {
      sent.push(opts.html);
      return { status: "skipped", reason: "ZZTEST" };
    },
  };
});

import authRoutes from "../src/routes/auth";
import { HASHED_TOKEN_PREFIX, storedTokenKey } from "../src/services/token-hash";

const EMAIL = "zztest.buyer@zztest.invalid";
const DDL = `
CREATE TABLE roles (id integer primary key, name text unique, description text, permissions text not null default '[]', is_system integer default 0, scope_to_pic integer default 0);
CREATE TABLE users (id integer primary key, email text unique not null, name text, password_hash text, role_id integer not null,
  status text not null default 'invited', status_reason text, invited_by integer, invited_at text, joined_at text, last_login_at text,
  department_id integer, position_id integer, manager_id integer, totp_enabled integer default 0, sso_source text);
CREATE TABLE sessions (token text primary key, user_id integer not null, expires_at text not null, origin text, renew_seconds integer);
CREATE TABLE password_resets (id integer primary key, user_id integer, token text, requested_by integer, expires_at text, consumed_at text, created_at text default (datetime('now')));
CREATE TABLE app_settings (key text primary key, value text, updated_at text);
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
const env = { DB, PUBLIC_APP_URL: "https://engine.zztest.invalid" } as never;
const post = (path: string, body: unknown) =>
  authRoutes.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, env);
const linkToken = () => /\/reset\/([A-Za-z0-9_-]+)/.exec(sent.at(-1) ?? "")?.[1] ?? "";

beforeEach(() => {
  raw = new Database(":memory:");
  raw.exec(DDL);
  raw.prepare(`INSERT INTO roles (id, name) VALUES (1, 'ZZTEST')`).run();
  raw.prepare("INSERT INTO users (email, name, role_id, status, password_hash) VALUES (?, 'ZZTEST Buyer', 1, 'active', 'x')").run(EMAIL);
  sent.length = 0;
});

describe("DC-08: reset links are kept as a hash", () => {
  it("the database holds the hash, the email holds the token, and the token opens the link", async () => {
    expect((await post("/forgot-password", { email: EMAIL })).status).toBe(200);
    const token = linkToken();
    expect(token.length).toBeGreaterThan(20);
    const stored = (raw.prepare("SELECT token FROM password_resets").get() as { token: string }).token;
    expect(stored).toBe(await storedTokenKey(token));
    expect(stored.startsWith(HASHED_TOKEN_PREFIX)).toBe(true);
    expect(stored).not.toContain(token);
    expect((await authRoutes.request(`/reset/${token}`, {}, env)).status).toBe(200);
  });

  it("the stored hash is not a link", async () => {
    await post("/forgot-password", { email: EMAIL });
    const stored = (raw.prepare("SELECT token FROM password_resets").get() as { token: string }).token;
    expect((await authRoutes.request(`/reset/${encodeURIComponent(stored)}`, {}, env)).status).toBe(404);
    expect((await post(`/reset/${encodeURIComponent(stored)}`, { password: "ZZtest-Passw0rd!x" })).status).toBe(404);
  });

  it("a link sent before the change (plain token in the row) still works until it runs out", async () => {
    const uid = (raw.prepare("SELECT id FROM users").get() as { id: number }).id;
    raw.prepare("INSERT INTO password_resets (user_id, token, expires_at) VALUES (?, 'zztestLegacyResetToken0123456789', ?)").run(uid, new Date(Date.now() + 3_600_000).toISOString());
    expect((await post("/reset/zztestLegacyResetToken0123456789", { password: "ZZtest-Passw0rd!x-2" })).status).toBe(200);
  });
});
