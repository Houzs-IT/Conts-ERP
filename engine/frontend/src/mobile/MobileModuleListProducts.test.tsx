/* The phone Products list reads a page at a time (27 Dec 2026). It used to download the whole SKU master (18,000 SKUs,
 * read 1,000 at a time) and search, filter and sort it on the phone. Pinned: the list asks for 30, and the search box,
 * the category chip and the sort all reach the server, so each of them works over every SKU and not the 30 on screen. */
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

const asked: string[] = [];
vi.mock("../vendor/scm/lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../vendor/scm/lib/authed-fetch")>()),
  authedFetch: (path: string) => {
    asked.push(path);
    if (!path.startsWith("/mfg-products")) return Promise.resolve({});
    return Promise.resolve({ products: [{ id: "p1", code: "TL-1", name: "Floor tile", category: "WORKS", base_price_sen: 1000, status: "ACTIVE" }], total: 1, page: 0, pageSize: 30 });
  },
}));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ can: () => true, pageAccess: () => "full", user: { id: 1, permissions: ["*"] } }) }));
vi.mock("./FullPageButton", () => ({ FullPageButton: () => null }));

const { MobileModuleList, MODULE_CONFIGS } = await import("./MobileModuleList");

afterEach(() => { cleanup(); asked.length = 0; });

const skuReads = () => asked.filter((path) => path.startsWith("/mfg-products")).map((path) => new URLSearchParams(path.split("?")[1] ?? ""));
const open = async () => {
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MobileModuleList config={MODULE_CONFIGS.products!} /></QueryClientProvider>);
  await vi.waitFor(() => expect(skuReads().length).toBeGreaterThan(0));
};
const pause = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 350)); });

describe("phone Products list", () => {
  it("asks for the first 30 by name, never the whole master", async () => {
    await open();
    const first = skuReads()[0]!;
    expect(first.get("page")).toBe("0");
    expect(first.get("pageSize")).toBe("30");
    expect(first.get("sort")).toBe("name:asc");
    expect(skuReads().every((params) => params.has("page"))).toBe(true);
  });

  it("the search box, the category chip and the sort are answered by the server", async () => {
    await open();
    fireEvent.change(screen.getByPlaceholderText("Search name · SKU"), { target: { value: "tile" } });
    await pause();
    await vi.waitFor(() => expect(skuReads().some((params) => params.get("q") === "tile" && params.get("page") === "0")).toBe(true));

    // The chip carries no "(n loaded)" count: the rows on screen are one page of the server's answer.
    fireEvent.click(screen.getByRole("button", { name: "Lighting" }));
    await vi.waitFor(() => expect(skuReads().some((params) => params.get("category") === "LIGHTING" && params.get("q") === "tile")).toBe(true));

    fireEvent.change(screen.getByLabelText("Sort"), { target: { value: "price" } });
    await vi.waitFor(() => expect(skuReads().some((params) => params.get("sort") === "base_price_sen:desc" && params.get("category") === "LIGHTING")).toBe(true));
    expect(screen.queryByText(/chips and sorting use loaded rows/)).toBeNull();
  });
});
