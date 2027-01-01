import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import app, { keepStockCheck, stockCheckDue, verifyHealthAssertion } from "./health-route";

const SECRET = "x".repeat(40);
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sign(claims: Record<string, unknown>, secret = SECRET): Promise<string> {
  const enc = new TextEncoder();
  const body = b64(enc.encode(JSON.stringify(claims)));
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return `${body}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body))))}`;
}
const kept = { at: "2026-10-21T18:00:00.000Z", total: 2, items: [{ kind: "GRN", number: "GRN-EXAMPLE" }] };
const env = (over: Record<string, unknown> = {}) => ({
  CONTS_SSO_SECRET: SECRET, DB: { prepare: () => { throw new Error("must not be read"); } },
  SESSION_CACHE: { get: async () => kept, put: async () => undefined }, ...over,
});
const ask = (token: string, over?: Record<string, unknown>) =>
  new Hono().route("/h", app).request("/h", { headers: { "x-conts-health": token } }, env(over));

describe("/api/conts-health", () => {
  it("answers only a fresh statement made for it", async () => {
    const now = Date.now();
    expect(await verifyHealthAssertion(SECRET, await sign({ aud: "health", exp: now + 30_000 }), now)).toBe(true);
    expect(await verifyHealthAssertion(SECRET, await sign({ aud: "mail-waiting", exp: now + 30_000 }), now)).toBe(false);
    expect(await verifyHealthAssertion(SECRET, await sign({ aud: "health", exp: now - 1 }), now)).toBe(false);
    expect(await verifyHealthAssertion(SECRET, await sign({ aud: "health", exp: now + 600_000 }), now)).toBe(false);
    expect(await verifyHealthAssertion(SECRET, await sign({ aud: "health", exp: now + 30_000 }, "y".repeat(40)), now)).toBe(false);
    expect((await ask("nothing.here")).status).toBe(401);
    expect((await ask("nothing.here", { CONTS_SSO_SECRET: "" })).status).toBe(503);
  });

  it("gives the kept stock check, and null for what it could not read", async () => {
    const res = await ask(await sign({ aud: "health", exp: Date.now() + 30_000 }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ data: { ok: false, ms: null }, files: { ok: false }, ai_key: false, errors: null, stock: kept });
  });
});

describe("the nightly stock check", () => {
  const night = Date.parse("2026-10-21T18:30:00Z");
  it("is due once a night and never in the day", () => {
    expect(stockCheckDue(null, night)).toBe(true);
    expect(stockCheckDue({ ...kept, at: "2026-10-20T18:30:00Z" }, night)).toBe(true);
    expect(stockCheckDue({ ...kept, at: "2026-10-21T18:05:00Z" }, night)).toBe(false);
    expect(stockCheckDue(null, Date.parse("2026-10-21T04:00:00Z"))).toBe(false);
  });
  it("keeps the true total and at most 100 documents", () => {
    const issues = Array.from({ length: 130 }, (_, i) => ({ docType: "GRN", id: String(i), docNo: `GRN-EXAMPLE-${i}`, status: "POSTED" }));
    const k = keepStockCheck({ asOf: "2026-10-21T18:30:00Z", issueCount: 130, issues });
    expect([k.total, k.items.length]).toEqual([130, 100]);
  });
});
