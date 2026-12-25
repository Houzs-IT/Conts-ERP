// DC-02 (security audit, 15 Dec 2026): an engine account made by the Property OS sign-on survived offboarding there,
// and Forgot password gave it a standalone login. Pinned here, through the real routers, over a stand-in database
// (in-memory SQLite with the columns these routes read). Synthetic ZZTEST data only.
//   · a sign-on account never gets a reset link, never signs in with a password (even one set before this rule), and an
//     old reset link never sets one;
//   · POST /api/conts-sso/end (sent by Property OS when the person's access ends there) ends every session and AI
//     connector token and switches the account off, and only a valid end-access statement does it;
//   · the next sign-on from Property OS switches it back on; an account switched off in the engine itself stays off;
//   · a sign-on session lives about a day (not 7), and a one-read session five minutes;
//   · a change of rights in Property OS (POST /rights) reaches the account at once and signs nobody out; signing out
//     there in one browser (POST /sign-out) ends that browser's sessions here and nothing else.
import Database from "better-sqlite3";
import { beforeEach, describe, expect, it, vi } from "vitest";

const sent = vi.hoisted(() => [] as Array<{ to: unknown; purpose: unknown }>);
vi.mock("../src/services/email", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/services/email")>();
  return {
    ...real,
    sendEmail: async (_env: unknown, opts: { to: unknown; purpose: unknown }) => {
      sent.push({ to: opts.to, purpose: opts.purpose });
      return { status: "skipped", reason: "ZZTEST" };
    },
  };
});

import sso from "../src/conts/sso";
import authRoutes from "../src/routes/auth";
import { hashPassword } from "../src/services/auth";
import { sidFor } from "../src/services/session-revocation";
import { storedTokenKey } from "../src/services/token-hash";
import { CONTS_AREAS } from "../src/conts/access";
import { CONTS_ACCESS_ENDED, statusReasonPatch } from "../src/conts/sso-account";

const SECRET = "zztest-sso-secret-0123456789abcdef0123456789";
const EMAIL = "zztest.clerk@zztest.invalid";

const DDL = `
CREATE TABLE roles (id integer primary key, name text unique, description text, permissions text not null default '[]', is_system integer default 0, scope_to_pic integer default 0);
CREATE TABLE users (id integer primary key, email text unique not null, name text, password_hash text, role_id integer not null,
  status text not null default 'invited', status_reason text, invited_by integer, invited_at text, joined_at text, last_login_at text,
  department_id integer, position_id integer, manager_id integer, totp_enabled integer default 0, sso_source text);
CREATE TABLE sessions (token text primary key, user_id integer not null, expires_at text not null, origin text, renew_seconds integer, sso_ref text);
CREATE TABLE app_settings (key text primary key, value text, updated_at text);
CREATE TABLE password_resets (id integer primary key, user_id integer, token text, requested_by integer, expires_at text, consumed_at text, created_at text default (datetime('now')));
CREATE TABLE invitations (id integer primary key, email text, role_id integer, token text, invited_by integer, expires_at text, accepted_at text, created_at text, department_id integer, position_id integer, manager_id integer);
CREATE TABLE mcp_tokens (id text primary key, user_id integer not null, revoked_at text);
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
const kv = new Map<string, string>();
const SESSION_CACHE = {
  get: async (k: string) => kv.get(k) ?? null,
  put: async (k: string, v: string) => void kv.set(k, v),
  delete: async (k: string) => void kv.delete(k),
};
const env = { DB, CONTS_SSO_SECRET: SECRET, PUBLIC_APP_URL: "https://engine.zztest.invalid" } as never;
const envWithBoard = { DB, SESSION_CACHE, CONTS_SSO_SECRET: SECRET } as never;
const ctx = { waitUntil: (p: Promise<unknown>) => void p.catch(() => undefined), passThroughOnException: () => undefined } as never;

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(bytes as Uint8Array).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sign(claims: Record<string, unknown>, secret = SECRET): Promise<string> {
  const body = b64url(new TextEncoder().encode(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `${body}.${b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))}`;
}
/** Full in every supply chain area, no ledger or mail: the "*" role, as Property OS signs on a manager. */
const ACCESS = Object.fromEntries([...CONTS_AREAS.map((k) => [k, "full"]), ["ledger", "none"], ["mail", "none"]]);
const signOnStatement = () => sign({ email: EMAIL, name: "ZZTEST Clerk", role: "management", access: ACCESS, exp: Date.now() + 45_000 });

const post = (app: { fetch: (r: Request, e: never, c: never) => Response | Promise<Response> }, path: string, body: unknown) =>
  app.fetch(new Request(`https://engine.zztest.invalid${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), env, ctx);
const signOn = async (extra: Record<string, unknown> = {}) => post(sso, "/", { assertion: await signOnStatement(), ...extra });
const user = () => raw.prepare("SELECT id, status, status_reason, password_hash, sso_source FROM users WHERE email = ?").get(EMAIL) as
  { id: number; status: string; status_reason: string | null; password_hash: string | null; sso_source: string | null };
const count = (sql: string, ...v: unknown[]) => (raw.prepare(sql).get(...(v as never[])) as { n: number }).n;
const hoursLeft = async (token: string) =>
  (Date.parse((raw.prepare("SELECT expires_at FROM sessions WHERE token = ?").get(await storedTokenKey(token)) as { expires_at: string }).expires_at) - Date.now()) / 3_600_000;

beforeEach(() => {
  raw = new Database(":memory:");
  raw.exec(DDL);
  raw.prepare(`INSERT INTO roles (id, name, permissions, is_system) VALUES (1, 'Owner', '["*"]', 1)`).run();
  sent.length = 0;
});

describe("DC-02: an account Property OS owns has no standalone login", () => {
  it("Forgot password sends a sign-on account nothing and makes no reset link", async () => {
    expect((await signOn()).status).toBe(200);
    const res = await post(authRoutes, "/forgot-password", { email: EMAIL });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(count("SELECT COUNT(*) AS n FROM password_resets")).toBe(0);
    expect(sent).toEqual([]);
  });

  it("a password set before the rule (an earlier reset) does not sign a sign-on account in", async () => {
    expect((await signOn()).status).toBe(200);
    raw.prepare("UPDATE users SET password_hash = ? WHERE email = ?").run(await hashPassword("ZZtest-Passw0rd!x"), EMAIL);
    const before = count("SELECT COUNT(*) AS n FROM sessions");
    const res = await post(authRoutes, "/login", { email: EMAIL, password: "ZZtest-Passw0rd!x" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { token?: string }).token).toBeUndefined();
    expect(count("SELECT COUNT(*) AS n FROM sessions")).toBe(before);
  });

  it("an old reset link never sets a password on a sign-on account", async () => {
    expect((await signOn()).status).toBe(200);
    raw.prepare("INSERT INTO password_resets (user_id, token, expires_at) VALUES (?, 'zztest-reset-token', ?)").run(user().id, new Date(Date.now() + 3_600_000).toISOString());
    expect((await authRoutes.fetch(new Request("https://engine.zztest.invalid/reset/zztest-reset-token"), env, ctx)).status).toBe(410);
    const res = await post(authRoutes, "/reset/zztest-reset-token", { password: "ZZtest-Passw0rd!x" });
    expect(res.status).toBe(410);
    expect(user().password_hash).toBeNull();
  });

  it("an account made before the mark is marked at its next sign-on", async () => {
    raw.prepare("INSERT INTO users (email, name, role_id, status) VALUES (?, 'ZZTEST Clerk', 1, 'active')").run(EMAIL);
    expect(user().sso_source).toBeNull();
    expect((await signOn()).status).toBe(200);
    expect(user().sso_source).toBe("conts");
  });

  it("a password account that never used the sign-on still signs in with its password", async () => {
    raw.prepare("INSERT INTO users (email, name, role_id, status, password_hash) VALUES ('zztest.admin@zztest.invalid', 'ZZTEST Admin', 1, 'active', ?)").run(await hashPassword("ZZtest-Passw0rd!x"));
    const res = await post(authRoutes, "/login", { email: "zztest.admin@zztest.invalid", password: "ZZtest-Passw0rd!x" });
    expect(res.status).toBe(200);
  });
});

describe("DC-02: engine access follows Property OS", () => {
  it("the end-access message ends every session and AI connector token and switches the account off", async () => {
    const { token } = (await (await signOn()).json()) as { token: string };
    await signOn();
    const id = user().id;
    raw.prepare("INSERT INTO mcp_tokens (id, user_id) VALUES ('zztest-mcp', ?)").run(id);
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", id)).toBe(2);

    const res = await post(sso, "/end", { statement: await sign({ aud: "end-access", email: EMAIL, exp: Date.now() + 45_000 }) });
    expect(res.status).toBe(200);
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?", id)).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE token IN (?, ?)", token, await storedTokenKey(token))).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM mcp_tokens WHERE revoked_at IS NULL")).toBe(0);
    expect(user().status).toBe("disabled");
  });

  it("only a valid end-access statement is taken, and it never signs anyone in", async () => {
    await signOn();
    const wrongKey = await sign({ aud: "end-access", email: EMAIL, exp: Date.now() + 45_000 }, "zztest-not-the-secret-0123456789abcdef");
    const noAud = await signOnStatement();
    const stale = await sign({ aud: "end-access", email: EMAIL, exp: Date.now() - 1 });
    for (const statement of [wrongKey, noAud, stale]) expect((await post(sso, "/end", { statement })).status).toBe(401);
    expect(user().status).toBe("active");
    const asSignOn = await post(sso, "/", { assertion: await sign({ aud: "end-access", email: EMAIL, name: "x", role: "management", access: ACCESS, exp: Date.now() + 45_000 }) });
    expect(asSignOn.status).toBe(401);
  });

  it("the next sign-on from Property OS switches an ended account back on; an engine switch-off stays", async () => {
    await signOn();
    await post(sso, "/end", { statement: await sign({ aud: "end-access", email: EMAIL, exp: Date.now() + 45_000 }) });
    expect((await signOn()).status).toBe(200);
    expect(user()).toMatchObject({ status: "active", status_reason: null });

    raw.prepare("UPDATE users SET status = 'disabled', status_reason = 'ZZTEST switched off in the engine' WHERE email = ?").run(EMAIL);
    expect((await signOn()).status).toBe(403);
  });

  it("a sign-on session lives about a day, and a one-read session five minutes with no signed pass", async () => {
    const day = (await (await signOn()).json()) as { token: string };
    expect(await hoursLeft(day.token)).toBeGreaterThan(24);
    expect(await hoursLeft(day.token)).toBeLessThanOrEqual(26);
    const once = (await (await signOn({ once: true })).json()) as { token: string; session_pass?: string };
    expect((await hoursLeft(once.token)) * 60).toBeLessThanOrEqual(5);
    expect(once.session_pass).toBeUndefined();
  });

  it("the end-access message ends an engine-only account's sessions but leaves its status to the engine", async () => {
    raw.prepare("INSERT INTO users (email, name, role_id, status, password_hash) VALUES (?, 'ZZTEST Clerk', 1, 'active', 'x')").run(EMAIL);
    raw.prepare("INSERT INTO sessions (token, user_id, expires_at) VALUES ('zztest-own', ?, ?)").run(user().id, new Date(Date.now() + 3_600_000).toISOString());
    raw.prepare("INSERT INTO mcp_tokens (id, user_id) VALUES ('zztest-mcp', ?)").run(user().id);
    const res = await post(sso, "/end", { statement: await sign({ aud: "end-access", email: EMAIL, exp: Date.now() + 45_000 }) });
    expect(await res.json()).toEqual({ ok: true, found: true });
    expect(user()).toMatchObject({ status: "active", status_reason: null, sso_source: null });
    expect(count("SELECT COUNT(*) AS n FROM sessions")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM mcp_tokens WHERE revoked_at IS NULL")).toBe(0);
  });

  it("a refused sign-on does not make Property OS the owner of an account switched off here", async () => {
    raw.prepare("INSERT INTO users (email, name, role_id, status, status_reason) VALUES (?, 'ZZTEST Clerk', 1, 'disabled', 'ZZTEST left')").run(EMAIL);
    expect((await signOn()).status).toBe(403);
    expect(user().sso_source).toBeNull();
  });

  it("an admin's switch-off with no reason replaces Property OS's, so the next sign-on keeps the account off", async () => {
    await signOn();
    await post(sso, "/end", { statement: await sign({ aud: "end-access", email: EMAIL, exp: Date.now() + 45_000 }) });
    expect(user().status_reason).toBe(CONTS_ACCESS_ENDED);
    // PATCH /api/users/:id { status: 'disabled' } with no reason, as the Team page sends it.
    const reason = statusReasonPatch("disabled", undefined);
    expect(reason).toBeNull();
    raw.prepare("UPDATE users SET status = 'disabled', status_reason = ? WHERE email = ?").run(reason, EMAIL);
    expect((await signOn()).status).toBe(403);
    expect(statusReasonPatch("disabled", "  ZZTEST left  ")).toBe("ZZTEST left");
    expect(statusReasonPatch("active", "x")).toBeNull();
    expect(statusReasonPatch(undefined, undefined)).toBeUndefined();
  });
});

describe("an account follows the person", () => {
  it("someone invited here first still comes in from Property OS, and the invitation is cleared", async () => {
    raw.prepare("INSERT INTO users (email, name, role_id, status) VALUES (?, 'ZZTEST Clerk', 1, 'invited')").run(EMAIL);
    raw.prepare("INSERT INTO invitations (email, role_id, token) VALUES (?, 1, 'zztest-invite')").run(EMAIL);
    expect((await signOn()).status).toBe(200);
    expect(user()).toMatchObject({ status: "active", sso_source: "conts" });
    expect(count("SELECT COUNT(*) AS n FROM invitations")).toBe(0);
  });

  it("a new sign-in email renames the same account, and never takes another account's email", async () => {
    await signOn();
    const id = user().id;
    const rename = async (from: string, to: string) =>
      post(sso, "/rename", { statement: await sign({ aud: "rename-account", email: from, new_email: to, exp: Date.now() + 45_000 }) });
    expect((await post(sso, "/rename", { statement: await signOnStatement() })).status).toBe(401);
    raw.prepare("INSERT INTO users (email, name, role_id, status) VALUES ('zztest.other@zztest.invalid', 'ZZTEST Other', 1, 'active')").run();
    expect((await rename(EMAIL, "zztest.other@zztest.invalid")).status).toBe(409);
    expect((await rename(EMAIL, "zztest.new@zztest.invalid")).status).toBe(200);
    expect(raw.prepare("SELECT email FROM users WHERE id = ?").get(id)).toEqual({ email: "zztest.new@zztest.invalid" });
  });
});

describe("what changes in Property OS reaches a supply chain screen already open", () => {
  const LOWER = { ...ACCESS, ...Object.fromEntries(CONTS_AREAS.map((k) => [k, "view"])) };
  const NOTHING = Object.fromEntries(Object.keys(ACCESS).map((k) => [k, "none"]));
  const signOnAs = async (email: string, ref?: string) =>
    (await (await post(sso, "/", { assertion: await sign({ email, name: "ZZTEST", role: "management", access: ACCESS, exp: Date.now() + 45_000, ...(ref ? { session: ref } : {}) }) })).json()) as { token: string };
  const rights = async (people: unknown[], claims: Record<string, unknown> = {}) =>
    sso.fetch(new Request("https://engine.zztest.invalid/rights", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ statement: await sign({ aud: "rights", email: EMAIL, people, exp: Date.now() + 45_000, ...claims }) }) }), envWithBoard, ctx);
  const roleOf = (email: string) => (raw.prepare("SELECT role_id FROM users WHERE email = ?").get(email) as { role_id: number }).role_id;
  beforeEach(() => kv.clear());

  it("lowered rights move the account to another role now, void its passes, and leave everyone signed in", async () => {
    await signOnAs(EMAIL);
    await signOnAs("zztest.other@zztest.invalid");
    const res = await rights([
      { email: "ZZTest.Clerk@zztest.invalid", role: "operations_staff", access: LOWER },
      { email: "zztest.other@zztest.invalid", role: "management", access: ACCESS },
    ]);
    expect(await res.json()).toEqual({ ok: true, changed: 1 });
    expect(roleOf(EMAIL)).not.toBe(1);
    const permissions = JSON.parse((raw.prepare("SELECT permissions FROM roles WHERE id = ?").get(roleOf(EMAIL)) as { permissions: string }).permissions) as string[];
    expect(permissions).not.toContain("*");
    expect(roleOf("zztest.other@zztest.invalid")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM sessions")).toBe(2);
    expect(kv.has(`sess:revoked-uid:${user().id}`)).toBe(true);
    expect([...kv.keys()].filter((k) => k.startsWith("sess:revoked-uid:"))).toHaveLength(1);
    // Nothing left to change the second time.
    expect(await (await rights([{ email: EMAIL, role: "operations_staff", access: LOWER }])).json()).toEqual({ ok: true, changed: 0 });
  });

  it("rights that open nothing end the access", async () => {
    await signOnAs(EMAIL);
    expect(await (await rights([{ email: EMAIL, role: "operations_staff", access: NOTHING }])).json()).toEqual({ ok: true, changed: 1 });
    expect(user()).toMatchObject({ status: "disabled", status_reason: CONTS_ACCESS_ENDED });
    expect(count("SELECT COUNT(*) AS n FROM sessions")).toBe(0);
  });

  it("makes no account, and leaves one alone that is switched off or that Property OS does not own", async () => {
    raw.prepare("INSERT INTO users (email, name, role_id, status, sso_source) VALUES ('zztest.off@zztest.invalid', 'ZZTEST', 1, 'disabled', 'conts')").run();
    raw.prepare("INSERT INTO users (email, name, role_id, status) VALUES ('zztest.own@zztest.invalid', 'ZZTEST', 1, 'active')").run();
    const people = ["zztest.off", "zztest.own", "zztest.new"].map((n) => ({ email: `${n}@zztest.invalid`, role: "operations_staff", access: LOWER }));
    expect(await (await rights(people)).json()).toEqual({ ok: true, changed: 0 });
    expect(roleOf("zztest.off@zztest.invalid")).toBe(1);
    expect(roleOf("zztest.own@zztest.invalid")).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM users")).toBe(2);
  });

  it("signing out in one browser ends the sessions it opened, and nothing else of the person", async () => {
    const [here, there] = ["a".repeat(64), "b".repeat(64)];
    const mine = await signOnAs(EMAIL, here);
    const other = await signOnAs(EMAIL, there);
    raw.prepare("INSERT INTO mcp_tokens (id, user_id) VALUES ('zztest-mcp', ?)").run(user().id);
    const signOut = async (claims: Record<string, unknown>) =>
      sso.fetch(new Request("https://engine.zztest.invalid/sign-out", { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ statement: await sign({ aud: "sign-out", email: EMAIL, exp: Date.now() + 45_000, ...claims }) }) }), envWithBoard, ctx);
    expect(await (await signOut({ session: here })).json()).toEqual({ ok: true, ended: 1 });
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE token = ?", await storedTokenKey(mine.token))).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM sessions WHERE token = ?", await storedTokenKey(other.token))).toBe(1);
    expect(kv.has(`sess:revoked-sid:${await sidFor(mine.token)}`)).toBe(true);
    expect(kv.has(`sess:revoked-sid:${await sidFor(other.token)}`)).toBe(false);
    expect(kv.has(`sess:revoked-uid:${user().id}`)).toBe(false);
    expect(count("SELECT COUNT(*) AS n FROM mcp_tokens WHERE revoked_at IS NULL")).toBe(1);
    expect(user().status).toBe("active");
    // Somebody else's email never reaches these sessions.
    expect(await (await signOut({ session: there, email: "zztest.other@zztest.invalid" })).json()).toEqual({ ok: true, ended: 0 });
  });

  it("a session that cannot be marked is still a sign-on", async () => {
    raw.exec("ALTER TABLE sessions DROP COLUMN sso_ref");
    expect((await signOnAs(EMAIL, "a".repeat(64))).token).toBeTruthy();
    expect(count("SELECT COUNT(*) AS n FROM sessions")).toBe(1);
  });

  it("each message is taken only with its own mark", async () => {
    await signOnAs(EMAIL, "a".repeat(64));
    const claims = { email: EMAIL, exp: Date.now() + 45_000, people: [{ email: EMAIL, role: "operations_staff", access: LOWER }], session: "a".repeat(64) };
    for (const aud of ["end-access", "rename-account", undefined]) {
      const statement = await sign({ ...claims, ...(aud ? { aud } : {}) });
      expect((await post(sso, "/rights", { statement })).status).toBe(401);
      expect((await post(sso, "/sign-out", { statement })).status).toBe(401);
    }
    expect((await post(sso, "/sign-out", { statement: await sign({ ...claims, aud: "sign-out", session: "not a mark" }) })).status).toBe(401);
    expect(roleOf(EMAIL)).toBe(1);
    expect(count("SELECT COUNT(*) AS n FROM sessions")).toBe(1);
  });
});
