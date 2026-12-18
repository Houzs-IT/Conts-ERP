// DC-06 and DC-07 (security audit, 15 Dec 2026), through the real Worker app with no database bound.
//   · DC-07: GET /health answered anyone with the Supabase project ref and the REST key's role. It now says only that
//     the Worker is up and which commit it runs.
//   · DC-06: the CORS allow-list was Houzs's (houzscentury.com, 2990shome.com, the 2990 POS, localhost). It is now
//     Conts's own hosts only; localhost only with CORS_ALLOW_LOCALHOST = "true" (a local .dev.vars).
import { describe, expect, it } from "vitest";
import { app, corsOriginAllowed } from "../src/index";

const FAKE_KEY_PAYLOAD = Buffer.from(JSON.stringify({ role: "service_role", ref: "zztestprojectref" })).toString("base64url");
const env = {
  SUPABASE_URL: "https://zztestprojectref.supabase.invalid",
  SUPABASE_SERVICE_ROLE_KEY: `zztest.${FAKE_KEY_PAYLOAD}.zztest`,
} as never;

describe("DC-07: the public health check names nothing", () => {
  it("answers ok and the commit only", async () => {
    const res = await app.request("/health", {}, env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(Object.keys(body).sort()).toEqual(["ok", "sha"]);
    expect(JSON.stringify(body)).not.toContain("zztestprojectref");
    expect(JSON.stringify(body)).not.toContain("service_role");
  });

  it("the key's role and project moved behind the wildcard permission", async () => {
    const res = await app.request("/api/admin/health/rest-key", {}, env);
    expect(res.status).toBe(401);
  });
});

describe("DC-06: CORS answers Conts's own hosts only", () => {
  it.each([
    "https://erp.theconts.com",
    "https://staging-preview.theconts-os.pages.dev",
    "https://theconts-scm-live.pages.dev",
    "https://abc123.theconts-scm.pages.dev",
    "https://erp.dreamcrafter.my",
  ])("allows %s", (origin) => {
    expect(corsOriginAllowed(origin)).toBe(origin);
  });

  it.each([
    "https://erp.houzscentury.com",
    "https://erp.2990shome.com",
    "https://2990s-pos.pages.dev",
    "https://houzs-erp.pages.dev",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://erp.theconts.com",
    "https://theconts.com.zztest.invalid",
    "https://evil-theconts-os.pages.dev.zztest.invalid",
  ])("refuses %s", (origin) => {
    expect(corsOriginAllowed(origin)).toBeUndefined();
  });

  it("localhost only with the local switch", () => {
    expect(corsOriginAllowed("http://localhost:5173", { CORS_ALLOW_LOCALHOST: "true" })).toBe("http://localhost:5173");
    expect(corsOriginAllowed("http://localhost:5173", {})).toBeUndefined();
  });

  it("a preflight from a Houzs origin gets no allow-origin header", async () => {
    const res = await app.request("/api/auth/login", {
      method: "OPTIONS",
      headers: { Origin: "https://erp.houzscentury.com", "Access-Control-Request-Method": "POST" },
    }, env);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
