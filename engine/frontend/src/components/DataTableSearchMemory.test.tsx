/* chew, 7 Dec 2026: search Payment vouchers, open a voucher, press Back, and the search was gone. The search box now
   keeps its text for the visit, like the column funnels: a remount (opening a row and coming back) finds the same search
   and the same rows; a fresh page load opens clean; a table whose filters never persist keeps none. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DataTable, type Column } from "./DataTable";
import { resetInVisitSearches } from "./dataTableColFilterMemory";

type Row = { id: number; payee: string };
const rows: Row[] = [{ id: 1, payee: "MATCH CABINET" }, { id: 2, payee: "TNB" }, { id: 3, payee: "MATCH CABINET" }];
const columns: Column<Row>[] = [{ key: "payee", label: "Payee", render: (r) => r.payee, getValue: (r) => r.payee }];
const bodyCount = () => document.querySelectorAll("tbody tr[data-vrow]").length;
const table = (persistFilters = true) => (
  <DataTable tableId="pv-search-memory" columns={columns} rows={rows} getRowKey={(r) => r.id} clientSearch={{ placeholder: "Find" }} persistFilters={persistFilters} />
);

beforeEach(() => {
  localStorage.clear();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({ matches: false, media: query, onchange: null, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn() })),
  });
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1280 });
});
afterEach(() => { cleanup(); resetInVisitSearches(); });

describe("the search box remembers its text for the visit", () => {
  it("coming back to the list finds the same search and the same rows", async () => {
    const first = render(table());
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "MATCH" } });
    await waitFor(() => expect(bodyCount()).toBe(2));
    first.unmount();

    render(table());
    expect((screen.getByPlaceholderText("Find") as HTMLInputElement).value).toBe("MATCH");
    await waitFor(() => expect(bodyCount()).toBe(2));
  });

  it("a cleared search is forgotten; a fresh page load opens clean", async () => {
    const first = render(table());
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "MATCH" } });
    await waitFor(() => expect(bodyCount()).toBe(2));
    first.unmount();
    resetInVisitSearches();
    render(table());
    expect((screen.getByPlaceholderText("Find") as HTMLInputElement).value).toBe("");
    await waitFor(() => expect(bodyCount()).toBe(3));
  });

  it("a table whose filters never persist keeps no search either", async () => {
    const first = render(table(false));
    fireEvent.change(screen.getByPlaceholderText("Find"), { target: { value: "MATCH" } });
    await waitFor(() => expect(bodyCount()).toBe(2));
    first.unmount();
    render(table(false));
    expect((screen.getByPlaceholderText("Find") as HTMLInputElement).value).toBe("");
  });
});
