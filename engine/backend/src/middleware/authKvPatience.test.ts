// @vitest-project light
/* SIGN-IN CHECKS DO NOT WAIT FOR THE KEY-VALUE STORE, AND STILL REFUSE WHAT THEY REFUSED.
 *
 * Ported from Hookka's PR #2065. Every signed-in request used to await the store before doing
 * anything: with a signed pass, two reads of revocation keys that are normally absent; without one, a
 * read of the cached envelope and then a write of it before the answer left.
 *
 * Two halves, and the first one matters more:
 *   1. a signed-out or revoked session is refused, whatever the store does (answers, never answers,
 *      answers late, fails);
 *   2. a store that is slow or never answers does not hold a request up.
 *
 * The store and the database are fakes whose answers are released by hand, so "did not wait" is
 * proven by the request finishing while the store's answer is still held back, not by a stopwatch.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Env } from "../types";
import { auth } from "./auth";
import authRoutes from "../routes/auth";
import { deleteSession, getUserBySession, type AuthUser } from "../services/auth";
import { issueSessionPass } from "../services/session-pass";
import { revokeUser, sidFor } from "../services/session-revocation";
import { storedTokenKey } from "../services/token-hash";
import { KV_PATIENCE_MS, KV_SLOW, replyWaitUntil, within } from "../services/kv-patience";

const SECRET = "a-sufficiently-long-signing-secret";
const TOKEN = "kv-patience-session-token";
const UID = 42;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
const never = () => new Promise<void>(() => {});
function gate() {
  let open!: () => void;
  const closed = new Promise<void>((done) => { open = done; });
  return { closed, open };
}
async function until(what: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (what()) return;
    await sleep(5);
  }
  throw new Error(`never happened: ${label}`);
}

const isBoardKey = (key: string) => key.startsWith("sess:revoked-");

function fakeStore() {
  const kept = new Map<string, string>();
  const kv = {
    kept,
    calls: [] as string[],
    /** Awaited before a read or write answers; throw from it to fail the call. */
    beforeGet: (_key: string): Promise<void> | void => undefined,
    beforePut: (_key: string): Promise<void> | void => undefined,
    async get(key: string) {
      kv.calls.push(`get ${key}`);
      await kv.beforeGet(key);
      return kept.get(key) ?? null;
    },
    async put(key: string, value: string) {
      kv.calls.push(`put ${key}`);
      await kv.beforePut(key);
      kept.set(key, value);
    },
    async delete(key: string) {
      kv.calls.push(`delete ${key}`);
      kept.delete(key);
    },
  };
  return kv;
}

type SessionState = "live" | "gone" | "disabled";

function fakeDatabase(stored: string) {
  const db = {
    session: "live" as SessionState,
    rolePermissions: '["*"]',
    queries: [] as string[],
    /** Awaited before every answer; throw from it for an unreachable database. */
    before: (): Promise<void> | void => undefined,
    row() {
      if (db.session === "gone") return null;
      return {
        stored_token: stored, user_id: UID, id: UID, email: "tan@theconts.com", email_alias: null, name: "Tan",
        status: db.session === "disabled" ? "disabled" : "active",
        expires_at: new Date(Date.now() + 3_600_000).toISOString(), origin: null, renew_seconds: null,
        role_id: 1, role_name: "Owner", role_permissions: db.rolePermissions, scope_to_pic: 0,
        position_id: null, position_name: null, position_department_id: null, position_department_name: null,
        department_id: null, department_name: null, manager_id: null,
        policy_cohort: null, policy_profile: null, policy_money: null, policy_config: null, policy_fleet: null, policy_duty: null,
      };
    },
    prepare(sql: string) {
      const answer = async <T>(value: () => T): Promise<T> => {
        db.queries.push(sql.trim().split(/\s+/).slice(0, 3).join(" "));
        await db.before();
        return value();
      };
      const statement = {
        bind: () => statement,
        first: () => answer(() => db.row()),
        all: () => answer(() => ({ results: [] })),
        run: () => answer(() => {
          if (/^\s*DELETE FROM sessions WHERE token IN/.test(sql)) db.session = "gone";
          return { success: true };
        }),
      };
      return statement;
    },
  };
  return db;
}

async function world() {
  const stored = await storedTokenKey(TOKEN);
  const kv = fakeStore();
  const db = fakeDatabase(stored);
  const bindings = { DB: db, SESSION_CACHE: kv, SESSION_SIGNING_KEY: SECRET } as unknown as Env;
  const held: Promise<unknown>[] = [];
  const hold = (work: Promise<unknown>) => { held.push(work); };
  const ctx = { waitUntil: hold, passThroughOnException: () => undefined } as unknown as ExecutionContext;
  const cacheKey = `sess:${stored}`;
  return { kv, db, bindings, held, hold, ctx, cacheKey };
}

const PASS_USER = {
  id: UID, email: "tan@theconts.com", name: "Tan", email_alias: null,
  role_id: 1, role_name: "Owner", position_id: null, position_name: null,
  status: "active", permissions: ["*"], permissions_set: new Set(["*"]),
  manager_id: null, scope_to_pic: false, department_id: null, department_name: null,
  brand_scope: null, page_access: {} as AuthUser["page_access"], scm_l2_configured: false,
  authz_fingerprint: "fp-at-issue", session_origin: null,
} as unknown as AuthUser;

/** A pass issued five seconds ago, so a revocation stamped now is newer than it. */
const passFromFiveSecondsAgo = async () => issueSessionPass(PASS_USER, SECRET, Date.now() - 5_000, await sidFor(TOKEN));

function call(bindings: Env, pass: string | null, ctx?: ExecutionContext) {
  const app = new Hono<{ Bindings: Env }>();
  app.use("/api/*", auth);
  app.get("/api/ping", (c) => c.json({ path: c.get("authPath"), uid: c.get("user").id }));
  const headers: Record<string, string> = { Authorization: `Bearer ${TOKEN}` };
  if (pass) headers["X-Session-Pass"] = pass;
  return app.request("/api/ping", { headers }, bindings, ctx);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("within: a bounded wait", () => {
  it("answers with the work when it comes in time, and with KV_SLOW when it does not", async () => {
    expect(await within(Promise.resolve("copy"))).toBe("copy");
    expect(await within(Promise.resolve(null))).toBeNull();
    expect(await within(never(), 5)).toBe(KV_SLOW);
    expect(KV_PATIENCE_MS).toBeLessThanOrEqual(50);
  });

  it("work left behind the answer is logged, never thrown", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const held: Promise<unknown>[] = [];
    const hold = replyWaitUntil({ executionCtx: { waitUntil: (work) => { held.push(work); } } });
    hold?.(Promise.reject(new Error("store down")));
    await expect(held[0]).resolves.toBeUndefined();
    expect(warned).toHaveBeenCalled();
    // No runtime to hold the work: there is no waitUntil, and callers then wait as before.
    const none = replyWaitUntil({ get executionCtx(): never { throw new Error("This context has no ExecutionContext"); } });
    expect(none).toBeUndefined();
  });
});

describe("the session read (no pass): refuses what it refused", () => {
  it("a signed-out session is refused, even with its envelope still in the store", async () => {
    const w = await world();
    const user = await getUserBySession(w.bindings, TOKEN, w.hold);
    expect(user?.id).toBe(UID);
    await Promise.all(w.held);
    expect(w.kv.kept.has(w.cacheKey), "the envelope was stored behind the answer").toBe(true);

    await deleteSession(w.bindings, TOKEN);
    // The worst case: the bust of the copy never landed.
    w.kv.kept.set(w.cacheKey, JSON.stringify(user));
    expect(await getUserBySession(w.bindings, TOKEN, w.hold)).toBeNull();
  });

  it("a signed-out session is refused while the store never answers", async () => {
    const w = await world();
    w.db.session = "gone";
    w.kv.beforeGet = never;
    expect(await getUserBySession(w.bindings, TOKEN, w.hold)).toBeNull();
  });

  it("a disabled account is refused and its session ended", async () => {
    const w = await world();
    w.db.session = "disabled";
    expect(await getUserBySession(w.bindings, TOKEN, w.hold)).toBeNull();
    expect(w.db.session).toBe("gone");
    expect(w.kv.kept.has(`sess:revoked-sid:${await sidFor(TOKEN)}`), "its pass is put on the board").toBe(true);
  });

  it("an envelope stored before a role change is not served", async () => {
    const w = await world();
    const before = await getUserBySession(w.bindings, TOKEN, w.hold);
    await Promise.all(w.held);
    expect(before?.permissions).toEqual(["*"]);

    w.db.rolePermissions = '["sales.read"]';
    const after = await getUserBySession(w.bindings, TOKEN, w.hold);
    expect(after?.permissions).toEqual(["sales.read"]);
  });
});

describe("the session read (no pass): does not wait for the store", () => {
  it("answers while the write of the envelope never finishes", async () => {
    const w = await world();
    w.kv.beforePut = never;
    const user = await getUserBySession(w.bindings, TOKEN, w.hold);
    expect(user?.id).toBe(UID);
    expect(w.held, "the write is handed to waitUntil").toHaveLength(1);
    expect(w.kv.calls).toContain(`put ${w.cacheKey}`);
    expect(w.kv.kept.has(w.cacheKey)).toBe(false);
  });

  it("answers from the database while the read of the envelope never answers", async () => {
    const w = await world();
    w.kv.beforeGet = never;
    const user = await getUserBySession(w.bindings, TOKEN, w.hold);
    expect(user?.id).toBe(UID);
    // The unanswered read and the write of the fresh envelope are both held by the runtime.
    expect(w.held).toHaveLength(2);
  });

  it("answers when the store fails on every call", async () => {
    const w = await world();
    const down = () => { throw new Error("store down"); };
    w.kv.beforeGet = down;
    w.kv.beforePut = down;
    const user = await getUserBySession(w.bindings, TOKEN, w.hold);
    expect(user?.id).toBe(UID);
    await expect(Promise.all(w.held)).resolves.toBeDefined();
  });

  it("without a waitUntil it waits for the write, exactly as before", async () => {
    const w = await world();
    const write = gate();
    w.kv.beforePut = () => write.closed;
    let answered = false;
    const reading = getUserBySession(w.bindings, TOKEN).then((user) => { answered = true; return user; });
    await until(() => w.kv.calls.includes(`put ${w.cacheKey}`), "the write started");
    await sleep(KV_PATIENCE_MS * 2);
    expect(answered, "nothing is left running with nobody holding it").toBe(false);
    write.open();
    expect((await reading)?.id).toBe(UID);
    expect(w.kv.kept.has(w.cacheKey)).toBe(true);
  });
});

describe("GET /api/auth/me, the head of every page load", () => {
  it("answers while the store never finishes a write, and refuses a signed-out session", async () => {
    const w = await world();
    w.kv.beforePut = never;
    const app = new Hono<{ Bindings: Env }>();
    app.route("/api/auth", authRoutes);
    const me = () => app.request("/api/auth/me", { headers: { Authorization: `Bearer ${TOKEN}` } }, w.bindings, w.ctx);
    const res = await me();
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { id: number } }).user.id).toBe(UID);

    w.db.session = "gone";
    expect((await me()).status).toBe(401);
  });
});

describe("a signed pass: refuses what it refused", () => {
  it("is honoured with no database read when the board answers 'not revoked'", async () => {
    const w = await world();
    const res = await call(w.bindings, await passFromFiveSecondsAgo(), w.ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: "pass", uid: UID });
    expect(w.db.queries).toEqual([]);
  });

  it("signed out: refused", async () => {
    const w = await world();
    const pass = await passFromFiveSecondsAgo();
    await deleteSession(w.bindings, TOKEN);
    const res = await call(w.bindings, pass, w.ctx);
    expect(res.status).toBe(401);
  });

  it("revoked for the person (role change, disable) and the session ended: refused", async () => {
    const w = await world();
    const pass = await passFromFiveSecondsAgo();
    await revokeUser(w.bindings, UID, Date.now());
    w.db.session = "gone";
    expect((await call(w.bindings, pass, w.ctx)).status).toBe(401);
  });

  it("revoked for the person with the session still live: the database's envelope, and a new pass", async () => {
    const w = await world();
    const pass = await passFromFiveSecondsAgo();
    await revokeUser(w.bindings, UID, Date.now());
    const res = await call(w.bindings, pass, w.ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: "session-db", uid: UID });
    expect(res.headers.get("X-Session-Pass"), "the revoked pass is replaced").toBeTruthy();
  });

  it("signed out while the board never answers: refused, time running out honours nothing", async () => {
    const w = await world();
    const pass = await passFromFiveSecondsAgo();
    await deleteSession(w.bindings, TOKEN);
    w.kv.beforeGet = (key) => (isBoardKey(key) ? never() : undefined);
    const res = await call(w.bindings, pass, w.ctx);
    expect(res.status).toBe(401);
  });

  it("signed out, the board answers late and the database later still: refused", async () => {
    const w = await world();
    const pass = await passFromFiveSecondsAgo();
    await deleteSession(w.bindings, TOKEN);
    const board = gate();
    const database = gate();
    w.kv.beforeGet = (key) => (isBoardKey(key) ? board.closed : undefined);
    w.db.queries.length = 0;
    w.db.before = () => database.closed;
    const asking = call(w.bindings, pass, w.ctx);
    await until(() => w.db.queries.length > 0, "the database was asked");
    board.open(); // "revoked"
    await sleep(KV_PATIENCE_MS);
    database.open();
    expect((await asking).status).toBe(401);
  });

  it("revoked on the board and the database unreachable: an error, never the pass", async () => {
    const w = await world();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const pass = await passFromFiveSecondsAgo();
    await revokeUser(w.bindings, UID, Date.now());
    const board = gate();
    w.kv.beforeGet = (key) => (isBoardKey(key) ? board.closed : undefined);
    w.db.before = () => { throw new Error("database unreachable"); };
    const asking = call(w.bindings, pass, w.ctx);
    await until(() => w.db.queries.length > 0, "the database was asked");
    board.open();
    expect((await asking).status).toBe(500);
  });

  it("a failing board still honours the pass: the rule it always had, unchanged", async () => {
    const w = await world();
    w.kv.beforeGet = (key) => { if (isBoardKey(key)) throw new Error("store down"); };
    const res = await call(w.bindings, await passFromFiveSecondsAgo(), w.ctx);
    expect(await res.json()).toEqual({ path: "pass", uid: UID });
  });
});

describe("a signed pass: does not wait for the board", () => {
  it("the board never answers: the database answers instead", async () => {
    const w = await world();
    w.kv.beforeGet = (key) => (isBoardKey(key) ? never() : undefined);
    const res = await call(w.bindings, await passFromFiveSecondsAgo(), w.ctx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ path: "session-db", uid: UID });
    // The pass in hand was not refused by anything: no second read is spent on a new one.
    expect(res.headers.get("X-Session-Pass")).toBeNull();
    expect(w.db.queries.filter((q) => q.startsWith("SELECT s.token"))).toHaveLength(1);
  });

  it("the board answers 'not revoked' after the wait, before the database: the pass", async () => {
    const w = await world();
    const board = gate();
    w.kv.beforeGet = (key) => (isBoardKey(key) ? board.closed : undefined);
    w.db.before = never;
    const asking = call(w.bindings, await passFromFiveSecondsAgo(), w.ctx);
    await until(() => w.db.queries.length > 0, "the database was asked");
    board.open();
    const res = await asking;
    expect(await res.json()).toEqual({ path: "pass", uid: UID });
    expect(w.held.length, "the database read is held to finish behind the answer").toBeGreaterThan(0);
  });

  it("the board answers 'revoked' after the wait: the database decides, and a new pass goes out", async () => {
    const w = await world();
    const pass = await passFromFiveSecondsAgo();
    await revokeUser(w.bindings, UID, Date.now());
    const board = gate();
    const database = gate();
    w.kv.beforeGet = (key) => (isBoardKey(key) ? board.closed : undefined);
    w.db.before = () => database.closed;
    const asking = call(w.bindings, pass, w.ctx);
    await until(() => w.db.queries.length > 0, "the database was asked");
    board.open();
    await sleep(KV_PATIENCE_MS);
    database.open();
    const res = await asking;
    expect(await res.json()).toEqual({ path: "session-db", uid: UID });
    expect(res.headers.get("X-Session-Pass")).toBeTruthy();
  });

  it("the board is slow and the database unreachable: the board's 'not revoked' still counts", async () => {
    const w = await world();
    const board = gate();
    w.kv.beforeGet = (key) => (isBoardKey(key) ? board.closed : undefined);
    w.db.before = () => { throw new Error("database unreachable"); };
    const asking = call(w.bindings, await passFromFiveSecondsAgo(), w.ctx);
    await until(() => w.db.queries.length > 0, "the database was asked");
    board.open();
    expect(await (await asking).json()).toEqual({ path: "pass", uid: UID });
  });

  it("with no runtime to hold work, the board is waited for, exactly as before", async () => {
    const w = await world();
    const board = gate();
    w.kv.beforeGet = (key) => (isBoardKey(key) ? board.closed : undefined);
    const asking = call(w.bindings, await passFromFiveSecondsAgo());
    await until(() => w.kv.calls.some((c) => isBoardKey(c.slice(4))), "the board was asked");
    await sleep(KV_PATIENCE_MS * 3);
    expect(w.db.queries, "the database is not asked behind anybody's back").toEqual([]);
    board.open();
    expect(await (await asking).json()).toEqual({ path: "pass", uid: UID });
  });
});
