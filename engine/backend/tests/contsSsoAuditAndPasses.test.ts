// DC-04, DC-09 and DC-10 (security audit, 15 Dec 2026) on the Property OS sign-on, through the real /api/conts-sso
// router over an in-memory SQLite stand-in and a map standing in for KV. Synthetic ZZTEST data only.
//   · DC-04: making an account, moving it to another role, and rewriting a role's keys left no audit row. Each does now.
//   · DC-09: a signed pass carries the role's keys for up to 8 hours; a role change at sign-on now voids the person's
//     passes on the revocation board, and a rewrite of a shared role voids every holder's.
//   · DC-10: a statement carrying a `jti` is taken once; one without is taken as before (Property OS does not send one
//     yet).
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it } from "vitest";
import sso from "../src/conts/sso";
import { CONTS_AREAS } from "../src/conts/access";
import { passIsRevoked } from "../src/services/session-revocation";

const SECRET = "zztest-sso-secret-0123456789abcdef0123456789";
const EMAIL = "zztest.clerk@zztest.invalid";
const DDL = `
CREATE TABLE roles (id integer primary key, name text unique, description text, permissions text not null default '[]', is_system integer default 0, scope_to_pic integer default 0);
CREATE TABLE users (id integer primary key, email text unique not null, name text, password_hash text, role_id integer not null,
  status text not null default 'invited', status_reason text, invited_by integer, invited_at text, joined_at text, last_login_at text,
  department_id integer, position_id integer, manager_id integer, totp_enabled integer default 0, sso_source text);
CREATE TABLE sessions (token text primary key, user_id integer not null, expires_at text not null, origin text, renew_seconds integer);
CREATE TABLE app_settings (key text primary key, value text, updated_at text);
CREATE TABLE audit_events (id integer primary key, actor_id integer, actor_email text, action text, entity_type text, entity_id text, summary text, meta text, ip text, request_id text);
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
let kvStore: Map<string, string>;
const KV = {
  get: async (k: string) => kvStore.get(k) ?? null,
  put: async (k: string, v: string) => void kvStore.set(k, v),
  delete: async (k: string) => void kvStore.delete(k),
};
const env = () => ({ DB, SESSION_CACHE: KV, CONTS_SSO_SECRET: SECRET }) as never;
const ctx = { waitUntil: (p: Promise<unknown>) => void p.catch(() => undefined), passThroughOnException: () => undefined } as never;

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(bytes as Uint8Array).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sign(claims: Record<string, unknown>): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `${body}.${b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))}`;
}
const levels = (level: string) => Object.fromEntries([...CONTS_AREAS.map((k) => [k, level]), ["ledger", "none"], ["mail", "none"]]);
const signOn = async (access: Record<string, string>, extra: Record<string, unknown> = {}) =>
  sso.fetch(new Request("https://engine.zztest.invalid/", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ assertion: await sign({ email: EMAIL, name: "ZZTEST Clerk", role: "operations_staff", access, exp: Date.now() + 45_000, ...extra }), once: true }),
  }), env(), ctx);
const audits = () => raw.prepare("SELECT action, entity_type, actor_email FROM audit_events ORDER BY id").all() as Array<{ action: string; entity_type: string; actor_email: string }>;
const userId = () => (raw.prepare("SELECT id FROM users WHERE email = ?").get(EMAIL) as { id: number }).id;

beforeEach(() => {
  raw = new Database(":memory:");
  raw.exec(DDL);
  kvStore = new Map();
});

describe("DC-04: the sign-on's account and role changes leave audit rows", () => {
  it("making the account and its role is recorded", async () => {
    expect((await signOn(levels("view"))).status).toBe(200);
    const rows = audits();
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["role.create", "user.create"]));
    expect(rows.every((r) => r.actor_email === "Property OS sign-on")).toBe(true);
  });

  it("a move to another role is recorded", async () => {
    await signOn(levels("view"));
    await signOn(levels("edit"));
    expect(audits().map((r) => r.action)).toContain("user.role_change");
  });
});

describe("DC-09: a role change voids the person's signed passes", () => {
  it("a pass issued before the move is revoked; one issued after is not", async () => {
    await signOn(levels("view"));
    const before = Date.now() - 1000;
    await signOn(levels("edit"));
    expect(await passIsRevoked(env(), userId(), null, before)).toBe(true);
    expect(await passIsRevoked(env(), userId(), null, Date.now() + 1000)).toBe(false);
  });

  it("a rewrite of a shared role's keys voids every holder's passes", async () => {
    await signOn(levels("view"));
    const role = raw.prepare("SELECT role_id FROM users WHERE email = ?").get(EMAIL) as { role_id: number };
    raw.prepare("UPDATE roles SET permissions = '[]' WHERE id = ?").run(role.role_id);
    const before = Date.now() - 1000;
    kvStore.clear();
    await signOn(levels("view"));
    expect(audits().map((r) => r.action)).toContain("role.permissions_update");
    expect(await passIsRevoked(env(), userId(), null, before)).toBe(true);
  });
});

describe("DC-10: a statement with a jti is taken once", () => {
  it("the same jti twice: the second is refused", async () => {
    const jti = "zztest-jti-0123456789abcdef";
    expect((await signOn(levels("view"), { jti })).status).toBe(200);
    expect((await signOn(levels("view"), { jti })).status).toBe(401);
  });

  it("statements without a jti work as before", async () => {
    expect((await signOn(levels("view"))).status).toBe(200);
    expect((await signOn(levels("view"))).status).toBe(200);
  });
});
