// The maintenance switch in front of the supply chain engine. The IT Hub is stood in for; email and codes are invented.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker from "../src/index";
import { engineDoor } from "../src/conts/system-upgrade/engine-door";
import { forgetUpgradeState } from "../src/conts/system-upgrade/state";
import { forgetHeld } from "../src/conts/system-upgrade/held";
import type { Env } from "../src/types";
import { fakeBucket } from "./helpers/fakeBucket";

const SECRET = "zz-mail-secret-for-tests";
const KEYS = `1:${btoa("k".repeat(32))}`;
const START = Date.parse("2027-01-09T14:00:00Z");
const MIN = 60_000;
const SITE = "https://erp.example";

let hub: { system: Record<string, unknown> | null; down: boolean; asked: number };
let files: ReturnType<typeof fakeBucket>;
let reached: Request[];
let answer: (request: Request) => Response | Promise<Response>;
let late: Promise<unknown>[];
let env: Env;

const plan = (over: Record<string, unknown> = {}) => ({
  changedAt: START - 60 * MIN, on: true, windowId: "w1", startsAt: new Date(START).toISOString(), serverClosesAt: new Date(START + 90_000).toISOString(),
  expectedEndAt: new Date(START + 180 * MIN).toISOString(), endedAt: null, note: { en: "", zh: "" }, testerHash: null, announceFrom: null, cancelled: null, ...over,
});
const ended = () => plan({ on: false, changedAt: Date.now(), endedAt: new Date().toISOString() });

async function ask(path: string, init: RequestInit = {}): Promise<Response> {
  const ctx = { waitUntil: (p: Promise<unknown>) => void late.push(p), passThroughOnException: () => undefined } as unknown as ExecutionContext;
  const res = await engineDoor(new Request(`https://engine.example${path}`, init), env, ctx, async (r) => {
    reached.push(r.clone());
    return answer(r);
  }, (origin) => (origin === SITE ? origin : undefined));
  while (late.length) await Promise.all(late.splice(0));
  return res;
}
const mail = (subject: string, secret = SECRET) =>
  ask("/api/mail-center/inbound", { method: "POST", headers: { "content-type": "application/json", "x-mail-secret": secret }, body: JSON.stringify({ subject }) });
const save = (headers: Record<string, string> = {}) => ask("/api/scm/things", { method: "POST", headers, body: "{}" });
const subjects = () => Promise.all(reached.filter((r) => r.url.endsWith("/inbound")).map(async (r) => ((await r.clone().json()) as { subject: string }).subject));
const go = (at: number) => vi.setSystemTime(at);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  go(START + 10 * MIN);
  forgetUpgradeState();
  forgetHeld();
  hub = { system: plan(), down: false, asked: 0 };
  files = fakeBucket();
  reached = [];
  late = [];
  answer = () => Response.json({ ok: true });
  env = { SYSTEM_UPGRADE_CODE: "CONTS", SYSTEM_UPGRADE_HOLD_KEYS: KEYS, MAIL_INBOUND_SECRET: SECRET, POD_BUCKET: files.bucket } as unknown as Env;
  vi.stubGlobal("fetch", async () => {
    hub.asked++;
    if (hub.down) throw new Error("no answer");
    return Response.json({ v: 1, now: new Date().toISOString(), systems: hub.system ? { CONTS: hub.system } : {} });
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the engine while the system is closed", () => {
  it("refuses a read and a save, readable from the website, as a closed system and never as a lost sign-in", async () => {
    for (const res of [await ask("/api/scm/things", { headers: { origin: SITE } }), await save({ origin: SITE })]) {
      expect(res.status).toBe(503);
      expect(res.headers.get("x-system-upgrade")).toBe("closed");
      expect(res.headers.get("retry-after")).toBe("60");
      expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
      const body = (await res.json()) as { code: string; error: string };
      expect(body.code).toBe("SYSTEM_UPGRADE");
      // The screens send a save again by themselves when they read these words.
      expect(body.error).not.toMatch(/briefly unavailable|warming up|try again in a moment/i);
    }
    expect(reached).toHaveLength(0);
  });

  it("still answers the health addresses and its own status", async () => {
    for (const path of ["/", "/health", "/health/db"]) expect((await ask(path)).status).toBe(200);
    expect(reached).toHaveLength(3);
    expect(await (await ask("/api/system-upgrade?detail=1")).json()).toMatchObject({ state: "closed", covered: true, ready: true, missing: [], held: 0, failed: 0 });
  });

  it("closes 90 seconds after the screens do, and refuses timers from the start", async () => {
    go(START + 80_000);
    expect((await save()).status).toBe(200);
    expect((await ask("/api/conts-cron/mail-outbox", { method: "POST" })).status).toBe(503);
    go(START + 91_000);
    expect((await save()).status).toBe(503);
  });

  it("lets somebody in with the right tester code only", async () => {
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("zz-code"))), (b) => b.toString(16).padStart(2, "0")).join("");
    hub.system = plan({ testerHash: hash });
    expect((await save({ "x-tester-pass": "zz-code" })).status).toBe(200);
    expect((await save({ "x-tester-pass": "zz-wrong" })).status).toBe(503);
  });
});

describe("email that arrives while closed", () => {
  it("is kept unreadable, and goes in after the opening in its order and with its own time", async () => {
    for (const subject of ["first", "second"]) {
      expect(await (await mail(subject)).json()).toEqual({ ok: true, held: true });
      go(Date.now() + MIN);
    }
    expect(files.keys("/held/")).toHaveLength(2);
    expect([...files.files.values()].map((f) => new TextDecoder().decode(f.bytes)).join()).not.toContain("first");
    expect(reached).toHaveLength(0);

    go(START + 60 * MIN);
    hub.system = ended();
    await ask("/api/system-upgrade");
    go(Date.now() + 16_000);
    await ask("/api/scm/things");
    expect(await subjects()).toEqual(["first", "second"]);
    expect(reached.filter((r) => r.url.endsWith("/inbound"))[0].headers.get("x-arrived-at")).toBe(new Date(START + 10 * MIN).toISOString());
    expect(files.keys("/held/")).toHaveLength(0);
  });

  it("also goes in when only the timer worker asks for the status", async () => {
    await mail("at night");
    hub.system = ended();
    forgetUpgradeState();
    reached = [];
    await ask("/api/system-upgrade");
    expect(await subjects()).toEqual(["at night"]);
  });

  it("is not accepted without the secret, without a key or without the file store", async () => {
    expect((await mail("x", "wrong")).status).toBe(503);
    files.state.down = true;
    expect((await mail("x")).status).toBe(503);
    files.state.down = false;
    env.SYSTEM_UPGRADE_HOLD_KEYS = undefined;
    expect((await mail("x")).status).toBe(503);
    expect(await (await ask("/api/system-upgrade?detail=1")).json()).toMatchObject({ ready: false });
  });

  it("waits behind what came before it, and nothing passes an email that does not go in", async () => {
    await mail("first");
    go(START + 60 * MIN);
    hub.system = ended();
    answer = (r) => (r.url.endsWith("/inbound") ? new Response("no", { status: 500 }) : Response.json({}));
    await ask("/api/scm/things");
    go(Date.now() + 1000);
    expect(await (await mail("second")).json()).toEqual({ ok: true, held: true });
    expect(files.keys("/held/")).toHaveLength(2);
    expect(new Set(await subjects())).toEqual(new Set(["first"]));

    answer = () => Response.json({});
    reached = [];
    go(Date.now() + 20_000);
    await ask("/api/scm/things");
    expect(await subjects()).toEqual(["first", "second"]);
  });

  it("counts for a person after five tries, is never thrown away, and is tried again after an hour", async () => {
    await mail("first");
    go(START + 60 * MIN);
    hub.system = ended();
    answer = (r) => (r.url.endsWith("/inbound") ? new Response("no", { status: 500 }) : Response.json({}));
    for (let i = 0; i < 6; i++) {
      await ask("/api/scm/things");
      go(Date.now() + 20_000);
    }
    expect(files.keys("/failed/")).toHaveLength(1);
    expect(await (await ask("/api/system-upgrade?detail=1")).json()).toMatchObject({ held: 0, failed: 1 });
    answer = () => Response.json({});
    go(Date.now() + 61 * MIN);
    await ask("/api/scm/things");
    expect(files.keys("/failed/")).toHaveLength(0);
  });
});

describe("the engine in normal use", () => {
  it("does not wait for the hub, and looks into no box that was seen empty", async () => {
    hub.system = null;
    await ask("/api/scm/things");
    const asked = hub.asked;
    await ask("/api/scm/things");
    await save();
    expect(hub.asked).toBe(asked);
    expect(reached).toHaveLength(3);
  });

  it("stays as it is when the hub does not answer: open stays open, closed stays closed", async () => {
    hub.down = true;
    expect((await save()).status).toBe(200);
    hub.down = false;
    forgetUpgradeState();
    await ask("/api/system-upgrade");
    hub.down = true;
    forgetUpgradeState();
    expect((await save()).status).toBe(503);
  });

  it("is untouched without a system code, and can be forced open", async () => {
    env.SYSTEM_UPGRADE_FORCE_OPEN_UNTIL = new Date(Date.now() + 60 * MIN).toISOString();
    expect((await save()).status).toBe(200);
    env.SYSTEM_UPGRADE_FORCE_OPEN_UNTIL = undefined;
    env.SYSTEM_UPGRADE_CODE = undefined;
    expect((await save()).status).toBe(200);
  });

  it("is what the deployed engine runs", async () => {
    const res = await worker.fetch(new Request("https://engine.example/api/scm/things"), env, { waitUntil: () => undefined } as unknown as ExecutionContext);
    expect(res.headers.get("x-system-upgrade")).toBe("closed");
  });
});
