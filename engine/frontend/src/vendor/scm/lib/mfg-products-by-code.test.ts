/* A document's own SKUs are asked for by code (27 Dec 2026), not found in a copy of the whole master. Pinned: every code
 * reaches the server once, in requests short enough for an address, and a saved document asks for any status. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const asked: URLSearchParams[] = [];
vi.mock("./authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./authed-fetch")>()),
  authedFetch: (path: string) => {
    const params = new URLSearchParams(path.split("?")[1] ?? "");
    asked.push(params);
    return Promise.resolve({ products: params.getAll("code").map((code) => ({ id: code, code, name: `Name of ${code}` })) });
  },
}));

const { fetchMfgProductsByCodes } = await import("./mfg-products-queries");

describe("fetchMfgProductsByCodes", () => {
  beforeEach(() => { asked.length = 0; });

  it("asks for each code once, 50 to a request, and hands back every SKU", async () => {
    const codes = Array.from({ length: 120 }, (_, i) => `SKU-${i}`);
    const products = await fetchMfgProductsByCodes([...codes, "SKU-0", " SKU-1 ", ""]);
    expect(asked.map((params) => params.getAll("code").length)).toEqual([50, 50, 20]);
    expect(products.map((p) => p.code).sort()).toEqual([...codes].sort());
    // New lines are offered ACTIVE SKUs only, so nothing asks for the others here.
    expect(asked.every((params) => !params.has("status"))).toBe(true);
  });

  it("a code with a comma, an ampersand or an inch mark arrives whole", async () => {
    const odd = ['DUNLOPILLO 5" MATT (S)', "TILE, GREY & WHITE"];
    const products = await fetchMfgProductsByCodes(odd);
    expect(asked[0]!.getAll("code")).toEqual(odd);
    expect(products.map((p) => p.code)).toEqual(odd);
  });

  it("a saved document asks for any status, so a SKU made inactive since still answers", async () => {
    await fetchMfgProductsByCodes(["OLD-1"], { anyStatus: true });
    expect(asked[0]!.get("status")).toBe("all");
  });

  it("no codes: no request", async () => {
    expect(await fetchMfgProductsByCodes(["", "  "])).toEqual([]);
    expect(asked).toHaveLength(0);
  });
});
