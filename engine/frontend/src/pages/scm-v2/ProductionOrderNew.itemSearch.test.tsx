import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// New production order (27 Dec 2026): the page read the whole SKU list (18,000 SKUs, 1,000 at a time) and drew all of it
// under every line's Item Code box. The box now offers the first 50 that match what is typed. Pinned: what is typed
// reaches the server, a code typed in full still fills the line's name and group when its SKU is read, and the whole
// list is never asked for.
const MASTER = [
  { id: "p1", code: "HK-1", name: "Hacking wall", category: "WORKS", status: "ACTIVE" },
  { id: "p2", code: "TL-1", name: "Floor tile 600", category: "LIGHTING", status: "ACTIVE" },
];
const skuReads: URLSearchParams[] = [];
vi.mock("../../vendor/scm/lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: (path: string) => {
    if (path.startsWith("/suppliers/material/")) return Promise.resolve({ bindings: [] });
    if (path.startsWith("/suppliers")) return Promise.resolve({ suppliers: [] });
    if (path.startsWith("/inventory/warehouses")) return Promise.resolve({ warehouses: [{ id: "w0", code: "WH-0", name: "Warehouse 0" }] });
    if (path.startsWith("/maintenance-config/resolved")) return Promise.resolve({ data: null });
    if (path.startsWith("/fabric-tracking")) return Promise.resolve({ fabrics: [] });
    if (path.startsWith("/special-addons")) return Promise.resolve({ addons: [] });
    if (!path.startsWith("/mfg-products")) return Promise.resolve({});
    const params = new URLSearchParams(path.split("?")[1] ?? "");
    skuReads.push(params);
    if (params.has("code")) return Promise.resolve({ products: MASTER.filter((p) => params.getAll("code").includes(p.code)) });
    const text = (params.get("search") ?? "").toLowerCase();
    const found = MASTER.filter((p) => `${p.code} ${p.name}`.toLowerCase().includes(text));
    return Promise.resolve({ products: found, more: false, total: found.length });
  },
}));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../components/Layout", () => ({ PageHeader: () => null }));

const { ProductionOrderNew } = await import("./ProductionOrderNew");

const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/scm/production-orders/new"]}><ProductionOrderNew /></MemoryRouter>
  </QueryClientProvider>,
);
const pause = (ms = 350) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)); });
const offered = (box: HTMLInputElement) => [...document.getElementById(box.getAttribute("list")!)!.querySelectorAll("option")].map((option) => option.value);
const wholeListReads = () => skuReads.filter((params) => !params.has("limit") && !params.has("code") && !params.has("supplierId"));

describe("New production order: the Item Code box searches the server", () => {
  beforeEach(() => { skuReads.length = 0; });

  it("offers the first page, then what matches the typed text", async () => {
    open();
    const box = screen.getByPlaceholderText(/Type or pick our internal SKU/) as HTMLInputElement;
    await vi.waitFor(() => expect(offered(box).sort()).toEqual(["HK-1", "TL-1"]));
    expect(await screen.findByText(/Pick any item from 2 SKUs/)).toBeTruthy();

    fireEvent.change(box, { target: { value: "tile" } });
    await pause();
    await vi.waitFor(() => expect(skuReads.some((params) => params.get("search") === "tile" && params.get("limit") === "50")).toBe(true));
    await vi.waitFor(() => expect(offered(box)).toEqual(["TL-1"]));

    // Picking the offered SKU fills the name at once.
    fireEvent.change(box, { target: { value: "TL-1" } });
    expect((screen.getByPlaceholderText(/auto-filled if bound/) as HTMLInputElement).value).toBe("Floor tile 600");
    await pause();
    expect(wholeListReads()).toHaveLength(0);
  });

  it("a code typed in full, faster than the search answers, still gets its name and group", async () => {
    open();
    const box = screen.getByPlaceholderText(/Type or pick our internal SKU/) as HTMLInputElement;
    await vi.waitFor(() => expect(offered(box).length).toBeGreaterThan(0));
    // Not among the rows on screen at the moment of typing.
    skuReads.length = 0;
    MASTER.push({ id: "p3", code: "ZZ-9", name: "Late arrival", category: "WORKS", status: "ACTIVE" });
    fireEvent.change(box, { target: { value: "ZZ-9" } });
    expect((screen.getByPlaceholderText(/auto-filled if bound/) as HTMLInputElement).value).toBe("");
    await pause();
    await vi.waitFor(() => expect((screen.getByPlaceholderText(/auto-filled if bound/) as HTMLInputElement).value).toBe("Late arrival"));
    expect(screen.getAllByText("WORKS").length).toBeGreaterThan(0);
    expect(skuReads.some((params) => params.getAll("code").includes("ZZ-9"))).toBe(true);
    expect(wholeListReads()).toHaveLength(0);
  });
});
