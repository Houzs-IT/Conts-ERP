// The AI action switches on Settings > AI Connector (owner, 14 Dec 2026; houzs-hub docs/ai-connector-page-spec.md):
// Turn all on / off and the single switch, each ONE statement with its audit rows, `expected` and the 409, who may
// call it, and Change history. Synthetic users only. The database is an in-memory stand-in that answers the two switch
// statements the way Postgres does; tests-pg/mcpSwitchesAll.pg.test.ts runs the real statement on Postgres.
import { Hono } from "hono";
import { describe, expect, test } from "vitest";
import type { Env } from "../../../types";
import type { AuthUser } from "../../../services/auth";
import settingsRoute from "./settings-route";
import { HISTORY_COUNT_SQL, HISTORY_MAX_PAGE, HISTORY_SQL, SEED_SWITCHES_SQL, SET_SWITCHES_SQL, SWITCH_KEYS, actionsState, historyChange, historyPage, moduleNeedsText } from "./switches";
import { HIGH_SWITCH, MAIN_SWITCH, moduleSwitch } from "../write/flow";
import { WRITE_CATALOG } from "./catalog.generated";

const ADMIN = { id: 7, email: "zztest.admin@example.invalid", name: "ZZTEST Admin", permissions: ["settings.manage"] };
const STAFF = { id: 8, email: "zztest.staff@example.invalid", name: "ZZTEST Staff", permissions: ["scm.access"] };
const APP = "http://localhost";
const SAME_ORIGIN = { "sec-fetch-site": "same-origin", origin: APP };
const sorted = (keys: readonly string[]) => [...keys].sort();
type AuditRow = { actorId: number; key: string; before: boolean; value: boolean; note: string | null };

function fakeDb({ on = [] as string[], failAudit = false, failSwitchWrite = false } = {}) {
  const settings = new Map<string, string>(on.map((k) => [k, JSON.stringify({ value: true })]));
  const audits: AuditRow[] = [];
  let statements = 0;
  const isOn = (k: string) => {
    const v = settings.get(k);
    return v !== undefined && JSON.parse(v).value === true;
  };
  const db = {
    prepare(sql: string) {
      return {
        bind: (...p: unknown[]) => ({
          async run() {
            if (sql !== SEED_SWITCHES_SQL) throw new Error(`unexpected run: ${sql.slice(0, 60)}`);
            for (const k of JSON.parse(String(p[0])) as string[]) if (!settings.has(k)) settings.set(k, '{"value":false}');
            return {};
          },
          async first<T>() {
            if (sql === HISTORY_COUNT_SQL) return { n: audits.length } as T;
            if (sql !== SET_SWITCHES_SQL) throw new Error(`unexpected first: ${sql.slice(0, 60)}`);
            statements++;
            const [keysJson, target, expectedJson, hasExpected, valueText, , , actorId, , , , note] = p as [string, boolean, string, boolean, string, string, number, number, string, string, boolean, string | null];
            const diff = sorted((JSON.parse(keysJson) as string[]).filter((k) => isOn(k) !== target));
            const expected = sorted(JSON.parse(expectedJson) as string[]);
            const ok = !hasExpected || JSON.stringify(diff) === JSON.stringify(expected);
            const row = { ok, would_change: JSON.stringify(diff), changed: "[]" };
            if (!ok || !diff.length) return row as T;
            // ONE statement: a failing part takes every switch change down with it.
            if (failAudit) throw new Error("audit_events insert failed");
            if (failSwitchWrite) throw new Error("app_settings write failed");
            for (const k of diff) audits.push({ actorId, key: k, before: !target, value: target, note });
            for (const k of diff) settings.set(k, valueText);
            row.changed = JSON.stringify(diff);
            return row as T;
          },
          async all<T>() {
            if (sql !== HISTORY_SQL) throw new Error(`unexpected all: ${sql.slice(0, 60)}`);
            const [limit, offset] = p as [number, number];
            const rows = audits.map((a, i) => ({ id: i + 1, created_at: `2026-12-14 0${i % 10}:00:00+00`, who: "ZZTEST Admin", entity_id: a.key, meta: JSON.stringify({ key: a.key, value: a.value, before: a.before, note: a.note }) })).reverse();
            return { results: rows.slice(offset, offset + limit) as T[] };
          },
        }),
      };
    },
  };
  // readSwitches (./adapter.ts) reads every mcp.write.% row through the same prepare().all().
  const read = {
    prepare: (sql: string) => {
      if (/FROM app_settings WHERE key LIKE/.test(sql)) return { all: async () => ({ results: [...settings].map(([key, value]) => ({ key, value })) }), bind: () => ({ all: async () => ({ results: [...settings].map(([key, value]) => ({ key, value })) }) }) };
      return db.prepare(sql);
    },
  };
  const onKeys = () => sorted([...settings.keys()].filter(isOn));
  return { db: read, settings, audits, onKeys, statements: () => statements };
}

function appAs(user: typeof ADMIN | null, fake: ReturnType<typeof fakeDb>) {
  const app = new Hono<{ Bindings: Env; Variables: { user: AuthUser } }>();
  app.use("*", async (c, next) => {
    if (user) c.set("user", user as unknown as AuthUser);
    await next();
  });
  app.route("/api/settings/ai-connector", settingsRoute);
  return { request: (path: string, init: RequestInit) => app.request(`${APP}/api/settings/ai-connector${path}`, init, { DB: fake.db }) };
}

const post = (app: ReturnType<typeof appAs>, body: unknown, headers: Record<string, string> = SAME_ORIGIN) =>
  app.request("/all", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const offKeysOf = (on: readonly string[]) => SWITCH_KEYS.filter((k) => !on.includes(k));

describe("AI action switches: the page rows", () => {
  test("main switch, every module, then High-risk actions last, each with its words", () => {
    const state = actionsState(new Set());
    expect(state.list.at(-1)?.key).toBe(HIGH_SWITCH);
    expect(state.list.at(-1)?.isHighRisk).toBe(true);
    expect(state.list.at(-1)?.name).toBe("High-risk actions");
    expect(state.list.filter((r) => r.isHighRisk)).toHaveLength(1);
    expect(state.list.every((r) => r.name && r.changes && r.needs)).toBe(true);
    expect(state.list.some((r) => r.key === MAIN_SWITCH)).toBe(false);
    expect(state.confirmMinutes).toBe(10);
    expect("perDay" in state || "perDayHigh" in state).toBe(false); // no daily limit to state (owner, 25 Dec 2026)
    expect(SWITCH_KEYS[0]).toBe(MAIN_SWITCH);
    expect(moduleNeedsText("renovation").length).toBeGreaterThan(0);
  });
});

describe("Turn all on / off", () => {
  test("turn all on: every switch in ONE statement, one audit row per switch that changed", async () => {
    const on = [moduleSwitch("renovation")];
    const fake = fakeDb({ on });
    const res = await post(appAs(ADMIN, fake), { enabled: true, expected: offKeysOf(on) });
    expect(res.status).toBe(200);
    const reply = (await res.json()) as { changed: string[]; actions: { enabled: boolean; list: { enabled: boolean }[] } };
    expect(fake.statements()).toBe(1);
    expect(fake.onKeys()).toEqual(sorted(SWITCH_KEYS));
    expect(sorted(reply.changed)).toEqual(sorted(offKeysOf(on)));
    expect(sorted(fake.audits.map((a) => a.key))).toEqual(sorted(offKeysOf(on)));
    expect(fake.audits.every((a) => a.actorId === ADMIN.id && a.before === false && a.value === true && a.note === "Turn all on")).toBe(true);
    expect(reply.actions.enabled).toBe(true);
    expect(reply.actions.list.every((x) => x.enabled)).toBe(true);
  });

  test("turn all off: every switch off, high-risk included", async () => {
    const on = [MAIN_SWITCH, HIGH_SWITCH, moduleSwitch("sales")];
    const fake = fakeDb({ on });
    const res = await post(appAs(ADMIN, fake), { enabled: false, expected: on });
    expect(res.status).toBe(200);
    expect(fake.onKeys()).toEqual([]);
    expect(sorted(fake.audits.map((a) => a.key))).toEqual(sorted(on));
    expect(fake.audits.every((a) => a.before === true && a.value === false && a.note === "Turn all off")).toBe(true);
  });

  test("idempotent: nothing to change writes nothing and no audit rows", async () => {
    const allOn = fakeDb({ on: [...SWITCH_KEYS] });
    const r1 = (await (await post(appAs(ADMIN, allOn), { enabled: true, expected: [] })).json()) as { changed: string[] };
    expect(r1.changed).toEqual([]);
    expect(allOn.audits).toHaveLength(0);
    const allOff = fakeDb();
    const r2 = (await (await post(appAs(ADMIN, allOff), { enabled: false, expected: [] })).json()) as { changed: string[] };
    expect(r2.changed).toEqual([]);
    expect(allOff.audits).toHaveLength(0);
  });

  test("expected that is not what would change: 409, nothing changes", async () => {
    const fake = fakeDb({ on: [HIGH_SWITCH] });
    const res = await post(appAs(ADMIN, fake), { enabled: true, expected: SWITCH_KEYS });
    expect(res.status).toBe(409);
    const reply = (await res.json()) as { error: string; code: string; wouldChange: string[] };
    expect(reply.error).toBe("The switches changed since you opened this. Check the list again.");
    expect(reply.code).toBe("switches_changed");
    expect(sorted(reply.wouldChange)).toEqual(sorted(offKeysOf([HIGH_SWITCH])));
    expect(fake.onKeys()).toEqual([HIGH_SWITCH]);
    expect(fake.audits).toHaveLength(0);
  });

  test("atomic: a failure in the statement leaves every switch as it was", async () => {
    const fake = fakeDb({ failSwitchWrite: true });
    const res = await post(appAs(ADMIN, fake), { enabled: true, expected: SWITCH_KEYS });
    expect(res.status).toBe(500);
    expect(fake.onKeys()).toEqual([]);
    expect(fake.audits).toHaveLength(0);
  });

  test("audit rows are in the same statement: a failed audit row leaves every switch unchanged (Turn all and single)", async () => {
    const fake = fakeDb({ on: [moduleSwitch("hr")], failAudit: true });
    const app = appAs(ADMIN, fake);
    expect((await post(app, { enabled: true, expected: offKeysOf([moduleSwitch("hr")]) })).status).toBe(500);
    expect(fake.onKeys()).toEqual([moduleSwitch("hr")]);
    const single = await app.request("", { method: "PATCH", headers: { "content-type": "application/json", ...SAME_ORIGIN }, body: JSON.stringify({ [MAIN_SWITCH]: true }) });
    expect(single.status).toBe(500);
    expect(fake.onKeys()).toEqual([moduleSwitch("hr")]);
  });

  test("single switch: one audit row when it changes, none when it is already so", async () => {
    const fake = fakeDb();
    const app = appAs(ADMIN, fake);
    const flip = () => app.request("", { method: "PATCH", headers: { "content-type": "application/json", ...SAME_ORIGIN }, body: JSON.stringify({ [HIGH_SWITCH]: true }) });
    expect((await flip()).status).toBe(200);
    expect(fake.audits.map((a) => [a.key, a.before, a.value, a.note])).toEqual([[HIGH_SWITCH, false, true, null]]);
    expect((await flip()).status).toBe(200);
    expect(fake.audits).toHaveLength(1);
  });

  test("single switch: a body turning some on and others off is refused and changes nothing", async () => {
    const fake = fakeDb({ on: [moduleSwitch("hr")] });
    const app = appAs(ADMIN, fake);
    const res = await app.request("", { method: "PATCH", headers: { "content-type": "application/json", ...SAME_ORIGIN }, body: JSON.stringify({ [HIGH_SWITCH]: true, [moduleSwitch("hr")]: false }) });
    expect(res.status).toBe(400);
    expect(fake.onKeys()).toEqual([moduleSwitch("hr")]);
    expect(fake.audits).toHaveLength(0);
  });

  test("permission: only settings.manage, the single switch's own permission", async () => {
    const fake = fakeDb();
    expect((await post(appAs(STAFF, fake), { enabled: true, expected: SWITCH_KEYS })).status).toBe(403);
    expect((await post(appAs(null, fake), { enabled: true, expected: SWITCH_KEYS })).status).toBe(401);
    expect(fake.statements()).toBe(0);
  });

  test("a connector token, the connector's in-process header or a write permit is refused", async () => {
    const fake = fakeDb();
    const app = appAs(ADMIN, fake);
    const extras: Record<string, string>[] = [{ authorization: "Bearer dcmcp_zz" }, { "x-conts-mcp-inner": "1" }, { "x-mcp-write-permit": "p_zz" }];
    for (const extra of extras) {
      const res = await post(app, { enabled: true, expected: SWITCH_KEYS }, { ...SAME_ORIGIN, ...extra });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { error: string }).error).toContain("never through the AI");
    }
    const history = await app.request("/switch-history", { headers: { authorization: "Bearer dcmcp_zz" } });
    expect(history.status).toBe(403);
    expect(fake.statements()).toBe(0);
  });

  test("another origin is refused; the app's own page is not", async () => {
    const fake = fakeDb();
    const app = appAs(ADMIN, fake);
    const others: Record<string, string>[] = [{ "sec-fetch-site": "cross-site", origin: "https://evil.example" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }, {}];
    for (const headers of others) {
      expect((await post(app, { enabled: true, expected: SWITCH_KEYS }, headers)).status).toBe(403);
    }
    expect(fake.onKeys()).toEqual([]);
    expect((await post(app, { enabled: true, expected: SWITCH_KEYS }, { origin: APP })).status).toBe(200);
  });

  test("a bad body is refused before anything is read", async () => {
    const fake = fakeDb();
    for (const body of [{ enabled: "yes", expected: [] }, { enabled: true }, { enabled: true, expected: [1] }]) {
      expect((await post(appAs(ADMIN, fake), body)).status).toBe(400);
    }
    expect(fake.statements()).toBe(0);
  });

  test("the route is excluded from the write catalog, as the single switch is", () => {
    const all = WRITE_CATALOG.find((e) => e.method === "POST" && e.path === "/api/settings/ai-connector/all");
    const one = WRITE_CATALOG.find((e) => e.method === "PATCH" && e.path === "/api/settings/ai-connector");
    expect(all?.tier).toBe("excluded");
    expect(one?.tier).toBe("excluded");
  });
});

describe("Change history", () => {
  test("page clamped to 1..400, 25 a page, newest first", async () => {
    expect([historyPage(undefined), historyPage("0"), historyPage("-3"), historyPage("abc"), historyPage("2.9"), historyPage("99999")]).toEqual([1, 1, 1, 1, 2, HISTORY_MAX_PAGE]);
    const fake = fakeDb();
    const app = appAs(ADMIN, fake);
    for (let i = 0; i < 30; i++) {
      await app.request("", { method: "PATCH", headers: { "content-type": "application/json", ...SAME_ORIGIN }, body: JSON.stringify({ [HIGH_SWITCH]: i % 2 === 0 }) });
    }
    const p1 = (await (await app.request("/switch-history?page=1", {})).json()) as { page: number; pageSize: number; total: number; changes: { key: string; name: string }[] };
    expect([p1.page, p1.pageSize, p1.total, p1.changes.length]).toEqual([1, 25, 30, 25]);
    expect(p1.changes[0].name).toBe("High-risk actions");
    const p2 = (await (await app.request("/switch-history?page=2", {})).json()) as { changes: unknown[] };
    expect(p2.changes).toHaveLength(5);
    const far = (await (await app.request("/switch-history?page=-1", {})).json()) as { page: number };
    expect(far.page).toBe(1);
    expect((await appAs(STAFF, fake).request("/switch-history", {})).status).toBe(403);
  });

  test("rows written before this page (value only) read as before = the opposite", () => {
    const old = historyChange({ id: 3, created_at: "2026-12-13 01:00:00+00", who: "ZZTEST Admin", entity_id: moduleSwitch("sales"), meta: JSON.stringify({ key: moduleSwitch("sales"), value: true }) });
    expect([old.name, old.before, old.after, old.note]).toEqual(["Sales", false, true, ""]);
  });
});
