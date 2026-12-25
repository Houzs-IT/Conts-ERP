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

describe("any link opened in a new tab from inside Property OS", () => {
  const press = (a: HTMLAnchorElement, init: MouseEventInit) => a.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, ...init }));
  const link = (href: string, target?: string) => {
    const a = document.createElement("a");
    a.setAttribute("href", href);
    if (target) a.target = target;
    document.body.appendChild(a);
    return a;
  };
  const SO = "https://erp.theconts.com/engine?path=%2Fscm%2Fsales-orders%2FTC-SO-2511-005";

  it("a right click, middle click or Ctrl+click points the link at Property OS; a plain click puts it back", async () => {
    const { onLinkPress } = await loadEmbed({ framed: true, referrer: "https://erp.theconts.com/finance/bank-reconciliation" });
    document.addEventListener("mousedown", onLinkPress, true);
    try {
      const a = link("/scm/sales-orders/TC-SO-2511-005");
      press(a, { button: 2 });
      expect(a.getAttribute("href")).toBe(SO);
      press(a, { button: 0 });
      expect(a.getAttribute("href")).toBe("/scm/sales-orders/TC-SO-2511-005");
      press(a, { button: 1 });
      expect(a.getAttribute("href")).toBe(SO);
      press(a, { button: 0 });
      press(a, { button: 0, ctrlKey: true });
      expect(a.getAttribute("href")).toBe(SO);
      press(a, { button: 0 });
      expect(link("/scm/sales-orders/TC-SO-2511-005", "_blank").getAttribute("href")).toBe("/scm/sales-orders/TC-SO-2511-005");
      const blank = link("/scm/sales-orders/TC-SO-2511-005", "_blank");
      press(blank, { button: 0 });
      expect(blank.getAttribute("href")).toBe(SO);
    } finally {
      document.removeEventListener("mousedown", onLinkPress, true);
      document.body.innerHTML = "";
    }
  });

  it("another site's link, and every link outside Property OS, is left alone", async () => {
    const framed = await loadEmbed({ framed: true, referrer: "https://erp.theconts.com/x" });
    expect(framed.newTabHref("https://www.hlb.com.my/statement")).toBeNull();
    const alone = await loadEmbed({ framed: false, referrer: "" });
    expect(alone.newTabHref("/scm/sales-orders/TC-SO-2511-005")).toBeNull();
  });
});

describe("the address printed scan codes carry", () => {
  it("inside Property OS is Property OS's own address", async () => {
    const { publicLinkOrigin } = await loadEmbed({ framed: true, referrer: "https://erp.theconts.com/supply/delivery-orders" });
    expect(publicLinkOrigin()).toBe("https://erp.theconts.com");
  });

  it("on Dream Crafter's address is that address", async () => {
    const { publicLinkOrigin } = await loadEmbed({ framed: true, referrer: "https://erp.dreamcrafter.my/supply/delivery-orders" });
    expect(publicLinkOrigin()).toBe("https://erp.dreamcrafter.my");
  });

  it("opened on its own is the engine's own address", async () => {
    const { publicLinkOrigin } = await loadEmbed({ framed: false, referrer: "" });
    expect(publicLinkOrigin()).toBe(window.location.origin);
  });

  it("in a frame no trusted page holds is the engine's own address, never the other site", async () => {
    const { publicLinkOrigin } = await loadEmbed({ framed: true, referrer: "https://evil.example/x" });
    expect(publicLinkOrigin()).toBe(window.location.origin);
  });
});
