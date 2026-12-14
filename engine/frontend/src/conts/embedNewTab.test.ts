// A new tab opened from a screen inside Property OS opens Property OS's own page for the screen, where the person is
// signed in (finance, 14 Dec 2026: an AP invoice opened from a new AP payment showed the sign-in page).
import { afterEach, describe, expect, it, vi } from "vitest";

const loadEmbed = async (opts: { framed: boolean; referrer: string }) => {
  vi.resetModules();
  Object.defineProperty(window, "top", { configurable: true, get: () => (opts.framed ? ({} as Window) : window) });
  Object.defineProperty(document, "referrer", { configurable: true, get: () => opts.referrer });
  return import("./embed");
};

afterEach(() => {
  Object.defineProperty(window, "top", { configurable: true, get: () => window });
  Object.defineProperty(document, "referrer", { configurable: true, get: () => "" });
});

describe("a new tab from inside Property OS", () => {
  it("opens Property OS's page for the screen, with the record in ?engine=", async () => {
    const { newTabAddress } = await loadEmbed({ framed: true, referrer: "https://erp.theconts.com/finance/payment-vouchers" });
    expect(newTabAddress("/scm/ap-invoices?open=8cd50163-32c1", "/finance/ap-invoices"))
      .toBe("https://erp.theconts.com/finance/ap-invoices?engine=%2Fscm%2Fap-invoices%3Fopen%3D8cd50163-32c1");
  });

  it("on its own, outside Property OS, the engine's own address as before", async () => {
    const { newTabAddress } = await loadEmbed({ framed: false, referrer: "" });
    expect(newTabAddress("/scm/purchase-invoices/pi-1", "/procurement/purchase-invoices")).toBe("/scm/purchase-invoices/pi-1");
  });

  it("in a frame no trusted page holds, the engine's own address: no other site is named", async () => {
    const { newTabAddress } = await loadEmbed({ framed: true, referrer: "https://evil.example/x" });
    expect(newTabAddress("/scm/ap-invoices?open=a1", "/finance/ap-invoices")).toBe("/scm/ap-invoices?open=a1");
  });
});
