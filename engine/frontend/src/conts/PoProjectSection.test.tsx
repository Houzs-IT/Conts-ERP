import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The Project section of a saved PO (chew, 16 Dec 2026). Pinned: a PO raised by hand can be given its project from the
// list the Purchase Orders right reads, and it is saved on the choice; one raised from an order, a cancelled one, or a
// person who may only view gets no button.
const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch }));

import { PoProjectSection } from "./PoProjectSection";

const BLOSSOM = { id: 7, code: "RN-2612-007", name: "BLOSSOM A-12-3" };
const option = (p: typeof BLOSSOM) => ({ ...p, customer_name: "MS LEE", contract_status: null, planned_handover_date: null, handed_over_at: null, created_at: "2026-12-01", done: false, funding: "customer" });
let saved: { project: typeof BLOSSOM | null; from: string | null };
/** Where the PO's lines take that project from, as the server finds it once the PO names one. */
let linesFrom: string | null;
let refusal: Error | null;
const requests = () => authedFetch.mock.calls.map(([url, init]) => `${(init as RequestInit | undefined)?.method ?? "GET"} ${String(url)}`);

beforeEach(() => {
  saved = { project: null, from: null };
  linesFrom = null;
  refusal = null;
  authedFetch.mockReset();
  authedFetch.mockImplementation((url: string, init?: RequestInit) => {
    if (init?.method === "PUT") {
      if (refusal) return Promise.reject(refusal);
      saved = { project: BLOSSOM, from: linesFrom };
      return Promise.resolve({ project: BLOSSOM });
    }
    return Promise.resolve(url.endsWith("/project-options") ? { projects: [option(BLOSSOM)] } : saved);
  });
});
afterEach(cleanup);

const show = (mayChange = true) => {
  const onSaved = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><PoProjectSection poId="po-1" reno={null} mayChange={mayChange} onSaved={onSaved} /></MemoryRouter>
    </QueryClientProvider>,
  );
  return onSaved;
};

describe("PoProjectSection", () => {
  it("a PO raised by hand is given its project in one choice", async () => {
    const onSaved = show();
    expect(await screen.findByText("No project")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Choose project" }));
    fireEvent.click(await screen.findByText("MS LEE"));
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
    fireEvent.click(await screen.findByText("MS LEE"));
    expect(await screen.findByText("This project comes from the sales order.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a refused save says why and keeps the choice open", async () => {
    refusal = new Error("This PO is cancelled, so its project cannot be changed.");
    const onSaved = show();
    fireEvent.click(await screen.findByRole("button", { name: "Choose project" }));
    fireEvent.click(await screen.findByText("MS LEE"));
    expect((await screen.findByRole("alert")).textContent).toBe(refusal.message);
    expect(onSaved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("No project")).toBeTruthy();
  });

  it("a PO raised from a sales order says where its project is from, with nothing to change", async () => {
    saved = { project: BLOSSOM, from: "sales order" };
    show();
    expect(await screen.findByText("This project comes from the sales order.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("someone who may only view sees the project and no button", async () => {
    show(false);
    expect(await screen.findByText("No project")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
