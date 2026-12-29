// The store review copy: what it takes to serve at all, what it may call, and what it answers itself.
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { signStaffAssertion, staffFromAssertion } from "../conts/staff-identity";
// @ts-expect-error -- a plain module of the app's scripts, with no types of its own.
import { engineStaffRows } from "../../../../scripts/lib/review-engine-staff.mjs";
import { guardedFetch } from "./fetch-guard";
import { egressPolicy, KEPT, LIVE_ONLY, reviewEnv, settingsProblems, type ReviewBindings } from "./env";
import { proveDatabase } from "./proof";
import { changesAccounts, isClosed } from "./refusals";
import { ROWS_PATH, takeRows } from "./rows";
import { standingIn } from "./stand-ins";

const installed = vi.hoisted(() => ({ policy: undefined as unknown }));
vi.mock("./install-guard", () => ({ setEgressPolicy: (p: unknown) => { installed.policy = p; } }));
const { reviewHandler } = await import("./handler");

/** What the tests read of the stand-ins' answers. */
type Answer = {
  id: string;
  content: Array<{ text: string }>;
  results: Array<{ geometry: { location: { lat: number } } }>;
  routes: Array<{ waypoint_order: number[]; legs: unknown[] }>;
  products: Array<{ Id: string }>;
  months: Record<string, { columns: Record<string, { income: number }> }>;
};

const REF = "abcdefghij0123456789";
const jwt = (claims: object) => `x.${btoa(JSON.stringify(claims))}.y`;
const GOOD = {
  HYPERDRIVE: { connectionString: "postgres://review_app@localhost/x" },
  SESSION_CACHE: {}, POD_BUCKET: {}, SO_ITEM_PHOTOS: {}, PUBLIC_ASSETS: {}, SLIPS: {},
  SUPABASE_URL: `https://${REF}.supabase.co`,
  SUPABASE_SERVICE_ROLE_KEY: "sb_secret_invented",
  SESSION_SIGNING_KEY: "invented-session-signing-key",
  PUBLIC_APP_URL: "https://copy-screens.example",
  REVIEW_PROJECT_REF: REF,
  REVIEW_SSO_SECRET: "copy".repeat(9),
} as unknown as ReviewBindings;
const LIVE_SECRET = "live".repeat(9);
const ctx = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;
const ask = (path: string, method = "GET") => new Request(`https://copy-engine.example${path}`, { method });

describe("settings", () => {
  it("accepts a complete set, with either kind of service key", () => {
    expect(settingsProblems(GOOD)).toEqual([]);
    expect(settingsProblems({ ...GOOD, SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: REF, role: "service_role" }) })).toEqual([]);
  });

  it("refuses when any one is missing, and when any live setting is there", () => {
    for (const name of [...KEPT, "REVIEW_PROJECT_REF", "REVIEW_SSO_SECRET"]) {
      expect(settingsProblems({ ...GOOD, [name]: undefined } as ReviewBindings), name).not.toEqual([]);
    }
    for (const name of LIVE_ONLY) {
      expect(settingsProblems({ ...GOOD, [name]: "set" } as ReviewBindings), name).toEqual([`${name} is a live setting and must not be set`]);
    }
  });

  it("refuses another project, a public key and a live screens address", () => {
    for (const wrong of [
      { SUPABASE_URL: "https://zzzzzzzzzzzzzzzzzzzz.supabase.co" },
      { SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: "zzzzzzzzzzzzzzzzzzzz", role: "service_role" }) },
      { SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: REF, role: "anon" }) },
      { SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_invented" },
      { REVIEW_PROJECT_REF: "not-a-ref" },
      { REVIEW_SSO_SECRET: "short" },
      { PUBLIC_APP_URL: "https://erp.theconts.com" },
      { PUBLIC_APP_URL: "https://theconts-scm-live.pages.dev" },
      { PUBLIC_APP_URL: "http://copy-screens.example" },
    ]) {
      expect(settingsProblems({ ...GOOD, ...wrong } as ReviewBindings), JSON.stringify(wrong)).not.toEqual([]);
    }
  });

  it("hands the engine the listed settings only, with the copy's sign-on secret", () => {
    const own = reviewEnv({ ...GOOD, SOMETHING_NEW: "value" } as unknown as ReviewBindings) as unknown as Record<string, unknown>;
    expect(own.SOMETHING_NEW).toBeUndefined();
    expect(own.REVIEW_SSO_SECRET).toBeUndefined();
    expect(own.CONTS_SSO_SECRET).toBe(GOOD.REVIEW_SSO_SECRET);
    expect(own.AUTOCOUNT_SYNC_DISABLED).toBe("true");
  });
});

describe("outside calls", () => {
  const policy = egressPolicy(GOOD);
  const sent: string[] = [];
  const send = (async (input: RequestInfo | URL) => { sent.push((input as Request).url); return new Response("ok"); }) as typeof fetch;
  const guarded = guardedFetch(send, () => policy);

  it("reaches the REST API of the copy's project and nothing else", async () => {
    await guarded(`${policy.restOrigin}/rest/v1/conts_staff`);
    expect(sent).toHaveLength(1);
    for (const address of ["https://zzzzzzzzzzzzzzzzzzzz.supabase.co/rest/v1/x", `${policy.restOrigin}/auth/v1/token`,
      `${policy.restOrigin}/storage/v1/object/x`, "https://example.com/", `${policy.appOrigin}/api/session`]) {
      await expect(guarded(address), address).rejects.toThrow("outside call refused");
    }
    await expect(guarded(`${policy.restOrigin}/rest/v1/x`, { headers: { "accept-profile": "pos" } })).rejects.toThrow("schema");
    expect(sent).toHaveLength(1);
  });

  it("refuses everything until the settings are checked", async () => {
    await expect(guardedFetch(send, () => null)(`${policy.restOrigin}/rest/v1/x`)).rejects.toThrow("not set up");
  });

  it("answers mail, AI, maps, stock and the app's callbacks itself", async () => {
    const never = vi.fn();
    const stood = standingIn(never as unknown as typeof fetch, () => policy.appOrigin);
    const post = (address: string, body: unknown) => stood(address, { method: "POST", body: JSON.stringify(body) }).then((r) => r.json() as Promise<Answer>);
    expect((await post("https://api.resend.com/emails", { to: "a@example.com" })).id).toMatch(/^demo-/);
    const read = await post("https://api.anthropic.com/v1/messages", { system: "You read ONE incoming bill/invoice.", messages: [] });
    expect(JSON.parse(read.content[0].text).vendorName).toBeTruthy();
    const bill = async (system: string, data: string) => JSON.parse((await post("https://api.anthropic.com/v1/messages", { system,
      messages: [{ role: "user", content: [{ type: "image", source: { type: "base64", media_type: "image/png", data } }] }] })).content[0].text) as Record<string, unknown>;
    for (const [prompt, fields] of [
      ["ONE incoming bill/invoice", ["vendorName", "totalRm", "invoiceNumber"]],
      ["SUPPLIER INVOICE (a printed bill", ["supplierName", "totalAmount", "invoiceNumber"]],
      ["supplier DELIVERY ORDER documents", ["supplierName", "doNo"]],
      ["workshop documents for a lorry fleet", ["workshopName", "totalRm", "docNo"]],
      ["ONE page of a Malaysian utility bill", ["amountDue", "accountNoVisible", "invoiceNo"]],
      ["CARD-TERMINAL / payment receipt", ["amountRm", "approvalCode"]],
    ] as const) {
      const [one, same, other] = [await bill(prompt, "Zmlyc3Q="), await bill(prompt, "Zmlyc3Q="), await bill(prompt, "c2Vjb25k")];
      expect(same, prompt).toEqual(one);
      for (const field of fields) expect(other[field], `${prompt}: ${field}`).not.toEqual(one[field]);
    }
    const map = await (await stood("https://maps.googleapis.com/maps/api/geocode/json?address=1+Example+Road")).json() as Answer;
    expect(map.results[0].geometry.location.lat).toBeGreaterThan(2);
    const route = await (await stood("https://maps.googleapis.com/maps/api/directions/json?origin=a&destination=b&waypoints=optimize:true|c|d")).json() as Answer;
    expect(route.routes[0].waypoint_order).toEqual([0, 1]);
    expect(route.routes[0].legs).toHaveLength(3);
    expect((await post("https://pim.hinlim.com:11115/api/v1/product", { id: ["A1"] })).products[0].Id).toBe("A1");
    const split = await post(`${policy.appOrigin}/api/supply-chain/pnl-rental-split`, { months: ["2026-11"] });
    expect(split.months["2026-11"].columns.ps.income).toBe(0);
    expect(never).not.toHaveBeenCalled();
    await stood("https://example.com/");
    expect(never).toHaveBeenCalledTimes(1);
  });
});

describe("the database proof", () => {
  const query = (me: object, mark: object[]) => async (text: string) => (text.includes("current_user::text") ? [me] : mark) as Record<string, unknown>[];
  const ME = { who: "review_app", powerful: 0, memberships: 0 };

  it("passes only for the copy's own login, database and REST API", async () => {
    expect(await proveDatabase(query(ME, [{ id: "m1" }]), async () => "m1")).toEqual([]);
    for (const [me, mark, rest] of [
      [{ ...ME, who: "scm_engine" }, [{ id: "m1" }], "m1"],
      [{ ...ME, powerful: 1 }, [{ id: "m1" }], "m1"],
      [{ ...ME, memberships: 1 }, [{ id: "m1" }], "m1"],
      [ME, [], "m1"],
      [ME, [{ id: "m1" }], "another"],
    ] as const) {
      expect(await proveDatabase(query(me, [...mark]), async () => rest)).not.toEqual([]);
    }
  });
});

describe("the door", () => {
  const seen: Array<Record<string, unknown>> = [];
  const app = { fetch: (_r: Request, env: unknown) => { seen.push(env as Record<string, unknown>); return new Response("engine"); } };

  it("answers 503 and runs nothing without its settings or its proof", async () => {
    seen.length = 0;
    const open = reviewHandler(app, async () => []);
    for (const env of [{} as ReviewBindings, { ...GOOD, CONTS_SSO_SECRET: LIVE_SECRET } as ReviewBindings]) {
      expect((await open(ask("/api/conts-sso", "POST"), env, ctx)).status).toBe(503);
      expect(installed.policy).toBeNull();
    }
    for (const prove of [async () => ["the review marker is missing"], async () => { throw new Error("down"); }]) {
      expect((await reviewHandler(app, prove)(ask("/api/scm/products"), GOOD, ctx)).status).toBe(503);
    }
    expect(seen).toHaveLength(0);
  });

  it("serves the engine its own settings once proved, but no closed address and no account change", async () => {
    seen.length = 0;
    const open = reviewHandler(app, async () => []);
    expect((await open(ask("/api/scm/products"), GOOD, ctx)).status).toBe(200);
    expect(seen[0]?.CONTS_SSO_SECRET).toBe(GOOD.REVIEW_SSO_SECRET);
    expect(seen[0]?.RESEND_API_KEY).toBe("review-stand-in");
    for (const path of ["/api/mcp", "/api/auth/login", "/api/auth/forgot-password", "/api/supplier-portal/x", "/api/mail-center/inbound", "/api/pos/auth"]) {
      expect((await open(ask(path, "POST"), GOOD, ctx)).status, path).toBe(404);
    }
    for (const [method, path] of [["POST", "/api/users"], ["PATCH", "/api/roles/1"], ["PATCH", "/api/auth/me"], ["POST", "/api/mail-center/access"]] as const) {
      expect((await open(ask(path, method), GOOD, ctx)).status, path).toBe(403);
    }
    expect(isClosed("/api/mcpx")).toBe(false);
    expect(changesAccounts("GET", "/api/users")).toBe(false);
  });
});

describe("the app's units and repairs", () => {
  const LISTS = { properties: [], owners: [], units: [{ id: "u9" }], jobs: [] };
  const secret = GOOD.REVIEW_SSO_SECRET!;
  const send = async (body: unknown, signedWith: string | null) => new Request(`https://copy-engine.example${ROWS_PATH}`, {
    method: "POST", body: JSON.stringify(body),
    headers: signedWith ? { "x-conts-staff": await signStaffAssertion(signedWith, { userId: "u", email: "u@example.com", exp: Date.now() + 30_000 }) } : {},
  });

  it("are kept when the app signed for them, and by nobody else", async () => {
    const requests = [{ id: "r1", requestNo: "DEMO-1", status: "SUBMITTED" }];
    const save = vi.fn(async () => requests);
    const taken = await takeRows(await send(LISTS, secret), GOOD, secret, save);
    expect(taken.status).toBe(200);
    expect(await taken.json()).toEqual({ ok: true, requests });
    expect(save).toHaveBeenCalledWith(GOOD.HYPERDRIVE!.connectionString, LISTS);
    save.mockClear();
    for (const key of [null, LIVE_SECRET]) expect((await takeRows(await send(LISTS, key), GOOD, secret, save)).status).toBe(401);
    expect((await takeRows(await send({ units: [] }, secret), GOOD, secret, save)).status).toBe(422);
    expect(save).not.toHaveBeenCalled();
  });

  it("are taken at the door, before the engine", async () => {
    const app = { fetch: vi.fn(() => new Response("engine")) };
    expect((await reviewHandler(app, async () => [])(await send(LISTS, LIVE_SECRET), GOOD, ctx)).status).toBe(401);
    expect(app.fetch).not.toHaveBeenCalled();
  });
});

describe("who the copy and the live engine believe", () => {
  const users = engineStaffRows() as Array<Record<"id" | "email" | "full_name" | "role" | "department", string> & { is_active: number }>;
  /** public.conts_staff over the seeded rows (migrations-pg/0299), with the sides migration 0145 gives the departments. */
  const SIDES: Record<string, string> = { Management: "both", Cleaning: "conts", Maintenance: "conts" };
  const view = users.filter((u) => u.role !== "owner").map((u) => ({
    id: u.id, full_name: u.full_name, email: u.email, department_id: u.department,
    department_side: SIDES[u.department], role: u.role, active: u.is_active === 1,
  }));
  const sb = {
    schema: () => sb, from: () => sb, select: () => sb,
    ilike: async (_column: string, pattern: string) => ({ data: view.filter((r) => r.email === pattern.replace(/\\(.)/g, "$1")), error: null }),
  };
  const claims = new Hono<{ Bindings: { CONTS_SSO_SECRET: string }; Variables: { supabase: unknown; staff: { userId: string } } }>();
  claims.use("*", async (c, next) => { c.set("supabase", sb); await next(); }, staffFromAssertion);
  claims.get("/me", (c) => c.json({ id: c.get("staff").userId }));
  const callAs = async (user: { id: string; email: string }, signedWith: string, serverSecret: string) =>
    claims.request("/me", { headers: { "x-conts-staff": await signStaffAssertion(signedWith, { userId: user.id, email: user.email, exp: Date.now() + 30_000 }) } },
      { CONTS_SSO_SECRET: serverSecret });

  it("knows each review sign-in by the same id and email, so its claims call answers", async () => {
    expect(users).toHaveLength(3);
    for (const user of users) {
      const res = await callAs(user, GOOD.REVIEW_SSO_SECRET!, GOOD.REVIEW_SSO_SECRET!);
      expect(res.status, user.email).toBe(200);
      expect(await res.json()).toEqual({ id: user.id });
    }
  });

  it("refuses a statement signed for the other side, both ways", async () => {
    const copySecret = (reviewEnv(GOOD) as unknown as { CONTS_SSO_SECRET: string }).CONTS_SSO_SECRET;
    for (const user of users) {
      expect((await callAs(user, LIVE_SECRET, copySecret)).status).toBe(401);
      expect((await callAs(user, copySecret, LIVE_SECRET)).status).toBe(401);
    }
  });
});
