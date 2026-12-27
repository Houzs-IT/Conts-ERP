import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Project section of a saved PO (chew, 16 Dec 2026). Pinned: a PO raised by hand can be given its project from the
// list the Purchase Orders right reads, and it is saved on the choice, and so can each of its lines ("per item line
// 可能多个project呢？"); one raised from an order, a cancelled one, or a person who may only view gets no button.
const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch }));

import { PoProjectSection } from "./PoProjectSection";
import type { PoLineRead } from "./poProject";

const BLOSSOM = { id: 7, code: "RN-2612-007", name: "BLOSSOM A-12-3" };
const CEDAR = { id: 8, code: "RN-2612-008", name: "CEDAR COURT B-8-2" };
const option = (p: typeof BLOSSOM) => ({ ...p, customer_name: "MS LIMA", contract_status: null, planned_handover_date: null, handed_over_at: null, created_at: "2026-12-01", done: false, funding: "customer" });
const line = (itemId: string, sen: number, project: typeof BLOSSOM | null = null, from: PoLineRead["from"] = project && "line"): PoLineRead => ({ itemId, project, from, sen });
let saved: { project: typeof BLOSSOM | null; from: string | null; lines: PoLineRead[] };
/** Where the PO's lines take that project from, as the server finds it once the PO names one. */
let linesFrom: string | null;
let refusal: Error | null;
const requests = () => authedFetch.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? "GET"} ${String(url)}`);

beforeEach(() => {
  saved = { project: null, from: null, lines: [] };
  linesFrom = null;
  refusal = null;
  authedFetch.mockReset();
  authedFetch.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      if (refusal) return Promise.reject(refusal);
      const { projectId } = JSON.parse(String(init.body)) as { projectId: number | null };
      const chosen = [BLOSSOM, CEDAR].find((p) => p.id === projectId) ?? null;
      const itemId = /\/items\/(.+)\/project$/.exec(url)?.[1];
      saved = itemId
        ? { ...saved, lines: saved.lines.map((l) => (l.itemId === itemId ? line(itemId, l.sen, chosen) : l)) }
        : { ...saved, project: chosen, from: linesFrom };
      return Promise.resolve({ project: chosen });
    }
    return Promise.resolve(url.endsWith("/project-options") ? { projects: [option(BLOSSOM), option(CEDAR)] } : saved);
  });
});
afterEach(cleanup);

const list = async () => [...(await screen.findByRole("list", { name: "Amount by project" })).children].map((li) => li.textContent);

const show = (mayChange = true) => {
  const onSaved = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><PoProjectSection poId="po-1" reno={null} nameOfLine={(itemId) => `Delivery ${itemId}`} currency="MYR" mayChange={mayChange} onSaved={onSaved} /></MemoryRouter>
    </QueryClientProvider>,
  );
  return onSaved;
};

describe("PoProjectSection", () => {
  it("a PO raised by hand is given its project in one choice", async () => {
    const onSaved = show();
    expect(await screen.findByText("No project")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose project" }));
    fireEvent.click(await screen.findByText("BLOSSOM A-12-3"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(authedFetch).toHaveBeenCalledWith("/mfg-purchase-orders/po-1/project", { method: "PUT", body: JSON.stringify({ projectId: 7 }) });
    expect(requests()).toContain("GET /mfg-purchase-orders/project-options");
    expect(screen.getByRole("link", { name: "RN-2612-007" }).getAttribute("href")).toBe("/projects/7");
    expect(screen.getByRole("button", { name: "Change project" })).toBeTruthy();
  });

  it("a PO saved before its sales order had a project: once given that project, it is the order's and cannot be changed", async () => {
    linesFrom = "sales order";
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Choose project" }));
    fireEvent.click(await screen.findByText("BLOSSOM A-12-3"));
    expect(await screen.findByText("This project comes from the sales order.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a refused save says why and keeps the choice open", async () => {
    refusal = new Error("This PO is cancelled, so its project cannot be changed.");
    const onSaved = show();
    fireEvent.click(await screen.findByRole("button", { name: "Choose project" }));
    fireEvent.click(await screen.findByText("BLOSSOM A-12-3"));
    expect((await screen.findByRole("alert")).textContent).toBe(refusal.message);
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("No project")).toBeTruthy();
  });

  it("a PO raised from a sales order says where its project is from, with nothing to change", async () => {
    saved = { project: BLOSSOM, from: "sales order", lines: [line("1", 100, BLOSSOM, "sales order"), line("2", 200, BLOSSOM, "sales order")] };
    show();
    expect(await screen.findByText("This project comes from the sales order.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("each line is given its own project, one after another, and the section then says what goes to each", async () => {
    saved = { ...saved, lines: [line("1", 23_570), line("2", 5_650), line("3", 15_110)] };
    const onSaved = show();
    fireEvent.click(await screen.findByRole("button", { name: "Choose project" }));
    expect(screen.getByText("Delivery 2", { exact: false }).textContent).toBe("2. Delivery 2 · RM 56.50");
    fireEvent.click(screen.getByRole("combobox", { name: "Project of line 1" }));
    fireEvent.click(await screen.findByText("BLOSSOM A-12-3"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("combobox", { name: "Project of line 3" }));
    fireEvent.click(await screen.findByText("CEDAR COURT B-8-2"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(2));
    expect(requests().filter((r) => r.startsWith("PUT"))).toEqual(["PUT /mfg-purchase-orders/po-1/items/1/project", "PUT /mfg-purchase-orders/po-1/items/3/project"]);
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await list()).toEqual([
      "BLOSSOM A-12-3 · RN-2612-007 · 1 lineRM 235.70", "No project · 1 lineRM 56.50", "CEDAR COURT B-8-2 · RN-2612-008 · 1 lineRM 151.10",
    ]);
  });

  it("the whole PO is one choice when no line names its own", async () => {
    saved = { ...saved, lines: [line("1", 100), line("2", 200)] };
    const onSaved = show();
    fireEvent.click(await screen.findByRole("button", { name: "Choose project" }));
    fireEvent.click(screen.getByRole("combobox", { name: "Project" }));
    fireEvent.click(await screen.findByText("BLOSSOM A-12-3"));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("a line added by hand to a PO from a sales order can be given its own; the order's lines cannot", async () => {
    saved = { project: BLOSSOM, from: "sales order", lines: [line("1", 100, BLOSSOM, "sales order"), line("2", 200, BLOSSOM, "po")] };
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Change project" }));
    expect(screen.getAllByRole("combobox").map((box) => box.getAttribute("aria-label"))).toEqual(["Project of line 2"]);
    expect(screen.getAllByText("BLOSSOM A-12-3 · RN-2612-007, from the sales order")).toHaveLength(2);
  });

  it("one line that names its own project shows that one, and it can be changed there", async () => {
    saved = { project: BLOSSOM, from: null, lines: [line("1", 100, CEDAR)] };
    show();
    expect((await screen.findByRole("link", { name: "RN-2612-008" })).getAttribute("href")).toBe("/projects/8");
    fireEvent.click(screen.getByRole("button", { name: "Change project" }));
    expect(screen.getByRole("combobox", { name: "Project of line 1" })).toBeTruthy();
  });

  it("someone who may only view sees the project and no button", async () => {
    show(false);
    expect(await screen.findByText("No project")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
