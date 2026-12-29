// The address printed in a scan code: the main site when framed by it, the review copy's own when the page is marked.
import { afterEach, describe, expect, it, vi } from "vitest";

const framedBy = async (parent: string) => {
  vi.resetModules();
  vi.spyOn(window, "top", "get").mockReturnValue({} as Window);
  Object.defineProperty(document, "referrer", { configurable: true, get: () => `${parent}/` });
  return import("./embed");
};

afterEach(() => {
  vi.restoreAllMocks();
  delete (document as { referrer?: string }).referrer;
  document.head.querySelector('meta[name="conts-demo-copy"]')?.remove();
});

describe("publicLinkOrigin", () => {
  it("is the main site's when framed by it", async () => {
    const { publicLinkOrigin } = await framedBy("https://erp.theconts.com");
    expect(publicLinkOrigin()).toBe("https://erp.theconts.com");
  });

  it("is this site's own in the review copy", async () => {
    document.head.insertAdjacentHTML("beforeend", '<meta name="conts-demo-copy" content="1">');
    const { publicLinkOrigin } = await framedBy("https://erp.theconts.com");
    expect(publicLinkOrigin()).toBe(window.location.origin);
  });
});
