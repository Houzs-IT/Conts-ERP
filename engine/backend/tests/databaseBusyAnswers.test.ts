/* A database that turns the request away: the screens ask a read again by themselves on a 503, and never a save
   (21 Dec 2026: order pages answered 500, which nothing asks again). */
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const FULL = "(EMAXCONNSESSION) max clients reached in session mode - max clients are limited to pool_size: 15";
const db = vi.hoisted(() => ({ refusals: 0 }));

vi.mock("../src/db/pg", async (original) => ({
  ...(await original<typeof import("../src/db/pg")>()),
  getSql: () => {
    const unsafe = async () => { if (db.refusals-- > 0) throw new Error(FULL); return [{ n: 1 }]; };
    return { unsafe, begin: async (fn: (tx: unknown) => Promise<unknown>) => { await unsafe(); return fn({ unsafe }); } };
  },
}));

import { humanizeError } from "../src/index";
import renovationProject from "../src/routes/renovationProject";
import { runScmPgCommand } from "../src/scm/lib/pg-supabase-transaction";
import { handle } from "../src/scm/routes/renovation";
import { signOrderNow } from "../src/scm/routes/renovation-new-order";

const ENV = { DATABASE_URL: "postgres://test" };
/** What the two clients look for before they send a save again by themselves (api/client.ts, authed-fetch.ts). */
const SENT_AGAIN = /briefly unavailable|warming up|try again in a moment/i;

async function ask(app: Hono, path: string, env: Record<string, unknown>, method = "GET") {
  const answer = Promise.resolve(app.request(path, { method }, env));
  await vi.runAllTimersAsync();
  const res = await answer;
  return { status: res.status, body: await res.json() as { error?: string; message?: string; rows?: unknown } };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("renovation order routes", () => {
  const app = new Hono();
  app.get("/order", handle(null, async (c, { sqlRead }) => c.json({ rows: await sqlRead.q("select 1") })) as never);
  app.post("/order", handle(null, async (c, { tx }) => c.json({ rows: await tx((t) => t.q("insert into t values (1)")) })) as never);
  app.post("/lost", handle(null, async (c, { tx }) => c.json({ rows: await tx(async () => { throw new Error("write CONNECTION_CLOSED"); }) })) as never);

  it("reads and saves once a connection is free", async () => {
    db.refusals = 2;
    expect(await ask(app, "/order", ENV)).toEqual({ status: 200, body: { rows: [{ n: 1 }] } });
    db.refusals = 2;
    expect(await ask(app, "/order", ENV, "POST")).toEqual({ status: 200, body: { rows: [{ n: 1 }] } });
  });

  it("answers busy when none comes free", async () => {
    db.refusals = 99;
    expect(await ask(app, "/order", ENV)).toEqual({ status: 503, body: { error: "database_busy", message: "The database is busy right now. Please try again." } });
    const save = await ask(app, "/order", ENV, "POST");
    expect(save).toEqual({ status: 503, body: { error: "database_busy", message: "The database is busy right now, so nothing was saved. Please try again." } });
    expect(save.body.message).not.toMatch(SENT_AGAIN);
  });

  it("does not call a save busy once its transaction has run", async () => {
    db.refusals = 0;
    expect(await ask(app, "/lost", ENV, "POST")).toMatchObject({ status: 500, body: { error: "renovation_failed" } });
  });
});

describe("a connection lost part-way through any other route", () => {
  const LOST = new Error("write CONNECTION_CLOSED");

  it("tells a save to check first, in words no screen sends again by itself", () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const answer = humanizeError(LOST, method);
      expect(answer.status).toBe(503);
      expect(answer.message).toMatch(/may not have gone through/);
      expect(answer.message).not.toMatch(SENT_AGAIN);
    }
  });

  it("still has a read asked again", () => {
    expect(humanizeError(LOST, "GET")).toMatchObject({ status: 503, message: expect.stringMatching(SENT_AGAIN) });
  });
});

describe("order commands", () => {
  const app = new Hono();
  app.post("/approve", (c) => runScmPgCommand(c, async () => c.json({ ok: true })));
  app.post("/lost", (c) => runScmPgCommand(c, async () => { throw new Error("write CONNECTION_CLOSED"); }));

  it("answers busy when no connection comes free, in words no screen sends again by itself", async () => {
    db.refusals = 99;
    const answer = await ask(app, "/approve", ENV, "POST");
    expect(answer).toMatchObject({ status: 503, body: { error: "database_busy" } });
    expect(answer.body.message).not.toMatch(SENT_AGAIN);
  });

  it("does not call a command busy once its transaction has run", async () => {
    db.refusals = 0;
    expect(await ask(app, "/lost", ENV, "POST")).toMatchObject({ status: 500, body: { error: "command_failed" } });
  });
});

describe("signing an order after its payment terms are saved", () => {
  it("keeps the save's own answer when the order cannot be read", async () => {
    const app = new Hono();
    app.use("*", async (c, next) => { c.set("user" as never, { id: "staff-1" } as never); c.set("companyId" as never, 1 as never); await next(); });
    app.put("/terms", handle(null, async (c, { tx }) => {
      const saved = await tx(async () => ({ instalments: 1 }));
      db.refusals = 99;
      return c.json({ ...saved, contract: await signOrderNow(c, "SO-1") });
    }) as never);
    const renovationInstall = { prepare: () => ({ bind: () => ({ first: async () => ({ value: "renovation" }) }) }) };
    db.refusals = 0;
    expect(await ask(app, "/terms", { ...ENV, DB: renovationInstall }, "PUT")).toEqual({ status: 200, body: { instalments: 1, contract: null } });
    expect(db.refusals).toBeLessThan(99);
  });
});

describe("the project board's rows", () => {
  const board = (message: string) => {
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 5, permissions: ["*"] } as never);
      c.set("companyId" as never, 1 as never);
      await next();
    });
    app.route("/", renovationProject);
    const stmt = { bind: () => stmt, all: async () => { throw new Error(message); }, first: async () => { throw new Error(message); } };
    return ask(app, "/board-rows", { DB: { prepare: () => stmt } });
  };

  it("answers 503 for a refused connection, 409 for anything else", async () => {
    expect((await board(FULL)).status).toBe(503);
    expect((await board('column "x" does not exist')).status).toBe(409);
  });
});
