import { describe, expect, it } from "vitest";
import { CONTS_AREAS } from "../access";
import { verifyAssertion } from "../sso";
import { readRecheckAnswer, recheckWithPropertyOs, signStatement, verifyConsent } from "./propertyOs";

const SECRET = "s".repeat(40);
const access = Object.fromEntries(CONTS_AREAS.map((a) => [a, "view"]));
const stmt = (claims: Record<string, unknown>, secret = SECRET) => signStatement(secret, { email: "amy@dreamcrafter.my", name: "Amy", role: "operations_staff", exp: Date.now() + 30_000, access, ...claims });

describe("the Allow screen's statement", () => {
  it("is accepted only for the one request it was made for", async () => {
    const t = await stmt({ purpose: "mcp-consent", request: "mcpa_one" });
    expect(await verifyConsent(SECRET, t, "mcpa_one")).toMatchObject({ email: "amy@dreamcrafter.my" });
    expect(await verifyConsent(SECRET, t, "mcpa_two")).toBeNull();
  });
  it("a plain sign-on statement, a re-check answer, a stale one or a forged one is not consent", async () => {
    expect(await verifyConsent(SECRET, await stmt({}), "mcpa_one")).toBeNull();
    expect(await verifyConsent(SECRET, await stmt({ purpose: "mcp-recheck", request: "mcpa_one" }), "mcpa_one")).toBeNull();
    expect(await verifyConsent(SECRET, await stmt({ purpose: "mcp-consent", request: "mcpa_one", exp: Date.now() - 1 }), "mcpa_one")).toBeNull();
    expect(await verifyConsent(SECRET, await stmt({ purpose: "mcp-consent", request: "mcpa_one" }, "x".repeat(40)), "mcpa_one")).toBeNull();
  });
  it("carries its purpose, so the sign-on route (which refuses any purpose) can tell it apart", async () => {
    expect((await verifyAssertion(SECRET, await stmt({ purpose: "mcp-consent", request: "mcpa_one" })))?.purpose).toBe("mcp-consent");
    expect((await verifyAssertion(SECRET, await stmt({})))?.purpose).toBeUndefined();
  });
});

describe("the hourly re-check with Property OS", () => {
  it("allowed: the person's current levels come back", async () => {
    const r = await readRecheckAnswer(SECRET, "Amy@DreamCrafter.my", { assertion: await stmt({ purpose: "mcp-recheck", allowed: true }) });
    expect(r).toMatchObject({ ok: true, access });
  });
  it("refused: Property OS's reason is passed on", async () => {
    const r = await readRecheckAnswer(SECRET, "amy@dreamcrafter.my", { assertion: await stmt({ purpose: "mcp-recheck", allowed: false, refusal: "This account is switched off in Property OS." }) });
    expect(r).toEqual({ ok: false, refused: true, reason: "This account is switched off in Property OS." });
  });
  it("an answer about someone else, for another purpose, or unsigned is not trusted (and is not a refusal)", async () => {
    for (const answer of [
      { assertion: await stmt({ purpose: "mcp-recheck", allowed: true, email: "bob@dreamcrafter.my" }) },
      { assertion: await stmt({ purpose: "mcp-consent", allowed: true }) },
      { assertion: await stmt({ purpose: "mcp-recheck", allowed: true }, "x".repeat(40)) },
      null,
    ]) {
      expect(await readRecheckAnswer(SECRET, "amy@dreamcrafter.my", answer)).toMatchObject({ ok: false, refused: false });
    }
  });
  it("asks Property OS with a statement it can verify, and an unreachable Property OS keeps the connection", async () => {
    const env = { CONTS_SSO_SECRET: SECRET, PUBLIC_APP_URL: "https://erp.theconts.com/" };
    let asked = "";
    const answered = await recheckWithPropertyOs(env, "amy@dreamcrafter.my", async (url, init) => {
      asked = url;
      const { statement } = JSON.parse(String(init.body)) as { statement: string };
      const [body] = statement.split(".");
      expect(JSON.parse(atob(body.replace(/-/g, "+").replace(/_/g, "/")))).toMatchObject({ aud: "mcp-recheck", email: "amy@dreamcrafter.my" });
      return new Response(JSON.stringify({ assertion: await stmt({ purpose: "mcp-recheck", allowed: true }) }), { status: 200 });
    });
    expect(asked).toBe("https://erp.theconts.com/api/supply-chain/mcp-recheck");
    expect(answered.ok).toBe(true);
    const down = await recheckWithPropertyOs(env, "amy@dreamcrafter.my", async () => {
      throw new Error("offline");
    });
    expect(down).toMatchObject({ ok: false, refused: false });
    expect(await recheckWithPropertyOs(env, "amy@dreamcrafter.my", async () => new Response("", { status: 502 }))).toMatchObject({ ok: false, refused: false });
  });
});
