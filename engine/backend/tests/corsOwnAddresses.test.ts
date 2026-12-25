// Cross-origin browser calls are answered for Conts' own addresses only; localhost only with CORS_ALLOW_LOCALHOST. Through
// the real Worker app.
import { describe, expect, it } from "vitest";
import { app, corsOriginAllowed } from "../src/index";

describe("cross-site calls are answered for Conts' own addresses only", () => {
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
    }, {} as never);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });
});
