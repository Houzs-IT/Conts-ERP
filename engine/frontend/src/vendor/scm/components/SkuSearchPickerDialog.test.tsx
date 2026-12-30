/* The Select items window over the whole SKU list (27 Dec 2026). It used to be handed every SKU (18,000, read 1,000 at a
 * time) and search them itself, so the screen behind it waited for the lot. Pinned here: what is typed reaches the
 * server, nothing typed asks for the first page only, and the whole list is never asked for. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MfgProductRow } from "../lib/mfg-products-queries";
import type { ItemPickerRow } from "./ItemPickerDialog";

const sku = (code: string, name: string, more: Partial<MfgProductRow> = {}): MfgProductRow =>
  ({ id: `id-${code}`, code, name, category: "WORKS", base_price_sen: null, price1_sen: null, status: "ACTIVE", unit_m3_milli: 0, ...more }) as MfgProductRow;
const MASTER = [sku("HK-1", "Hacking wall", { supplierSkus: ["AHS-900"], mainCostSen: 40000 }), sku("TL-1", "Floor tile 600"), sku("RENO-ADJUST", "System row")];

const asked: URLSearchParams[] = [];
vi.mock("../lib/authed-fetch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/authed-fetch")>()),
  authedFetch: (path: string) => {
    if (!path.startsWith("/mfg-products")) return Promise.resolve({});
    const params = new URLSearchParams(path.split("?")[1] ?? "");
    asked.push(params);
    const text = (params.get("search") ?? "").toLowerCase();
    return Promise.resolve({ products: MASTER.filter((p) => `${p.code} ${p.name}`.toLowerCase().includes(text)), more: false });
  },
}));

const { SkuSearchPickerDialog } = await import("./SkuSearchPickerDialog");

const toRow = (p: MfgProductRow): ItemPickerRow | null =>
  (p.code.startsWith("RENO-") ? null : { key: p.id, code: p.code, name: p.name, categoryLabel: "Works", supplierSku: p.supplierSkus?.join(" · ") });
const open = (props: Partial<Parameters<typeof SkuSearchPickerDialog>[0]> = {}) => {
  const onPick = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SkuSearchPickerDialog title="Select items" subtitle="All SKUs" toRow={toRow} onPick={onPick} onClose={() => {}} {...props} />
    </QueryClientProvider>,
  );
  return onPick;
};
const type = async (text: string) => {
  fireEvent.change(screen.getByPlaceholderText(/Search by item code/), { target: { value: text } });
  // The pause before a search is sent.
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
};

describe("Select items over the whole SKU list", () => {
  beforeEach(() => { asked.length = 0; });

  it("opens on the first page, never the whole list", async () => {
    open();
    await screen.findByText("HK-1");
    expect(asked.length).toBeGreaterThan(0);
    for (const params of asked) expect(params.get("limit")).toBe("50");
    expect(asked[0]!.has("search")).toBe(false);
  });

  it("sends what is typed to the server and shows its answer", async () => {
    open();
    await screen.findByText("HK-1");
    await type("tile");
    await vi.waitFor(() => expect(asked.some((params) => params.get("search") === "tile" && params.get("limit") === "50")).toBe(true));
    await vi.waitFor(() => expect(screen.queryByText("HK-1")).toBeNull());
    expect(screen.getByText("TL-1")).toBeTruthy();
  });

  it("a row this window must not offer is left out, and a pick hands back the SKU itself", async () => {
    const onPick = open();
    await screen.findByText("HK-1");
    expect(screen.queryByText("RENO-ADJUST")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /Add/ })[0]!);
    expect(onPick).toHaveBeenCalledWith(MASTER[0]);
  });

  it("for a purchase order asks for each SKU's suppliers and searches their codes", async () => {
    open({ withSuppliers: true });
    await screen.findByText("AHS-900");
    await type("AHS");
    await vi.waitFor(() => expect(asked.some((params) => params.get("search") === "AHS")).toBe(true));
    for (const params of asked) {
      expect(params.get("withMain")).toBe("1");
      expect(params.get("bySupplierSku")).toBe("1");
    }
  });

  it("a chosen category goes to the server too", async () => {
    open();
    await screen.findByText("HK-1");
    fireEvent.click(screen.getByRole("button", { name: "All categories" }));
    fireEvent.click(screen.getByRole("button", { name: "Lighting" }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
    await vi.waitFor(() => expect(asked.some((params) => params.get("category") === "LIGHTING")).toBe(true));
  });
});
