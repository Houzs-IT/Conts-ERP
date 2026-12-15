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
