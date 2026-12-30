import { describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { Env } from "../../types";
import { irCrmKick, sendChanges, PUSH_CODES } from "./push";

const store = (n: number) => {
  let rows = Array.from({ length: n }, (_, i) => ({ code: `S${i}`, seq: i + 1 }));
  return { left: () => rows.map((r) => r.code), again: (code: string) => { rows = [...rows.filter((r) => r.code !== code), { code, seq: 9_999 }]; },
    take: async (k: number) => [...rows].sort((a, b) => a.seq - b.seq).slice(0, k), done: async (codes: string[], upTo: number) => { rows = rows.filter((r) => !(codes.includes(r.code) && r.seq <= upTo)); } };
};

describe("telling the IR CRM what changed", () => {
  it("sends every changed code, a batch at a time", async () => {
    const s = store(PUSH_CODES + 5), tell = vi.fn(async (_codes: string[]) => true);
    expect(await sendChanges(s, tell)).toBe(PUSH_CODES + 5);
    expect(tell).toHaveBeenCalledTimes(2);
    expect(s.left()).toEqual([]);
  });
  it("keeps what the CRM did not take, and what changed again while it was being told", async () => {
    const down = store(3);
    expect(await sendChanges(down, async () => false)).toBe(0);
    expect(down.left()).toHaveLength(3);
    const s = store(2);
    await sendChanges(s, async () => { s.again("S0"); return true; });
    expect(s.left()).toEqual(["S0"]);
  });
  it("runs after a good save only, and never fails one", async () => {
    const run = vi.fn(async () => { throw new Error("CRM down"); }), waits: Promise<unknown>[] = [];
    const app = new Hono<{ Bindings: Env }>().use("*", irCrmKick(run)).get("/", (c) => c.text("ok")).post("/", (c) => c.text("saved")).post("/bad", (c) => c.text("no", 422));
    const ctx = { waitUntil: (p: Promise<unknown>) => void waits.push(p), passThroughOnException: () => undefined, props: {} };
    const env = { IR_CRM_KEY: "k".repeat(32), IR_CRM_URL: "https://crm.example" } as Env;
    await app.request("/", {}, env, ctx); await app.request("/bad", { method: "POST" }, env, ctx); await app.request("/", { method: "POST" }, {} as Env, ctx);
    expect(run).not.toHaveBeenCalled();
    expect((await app.request("/", { method: "POST" }, env, ctx)).status).toBe(200);
    await Promise.all(waits);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
