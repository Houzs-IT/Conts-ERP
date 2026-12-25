/* Conts: a renovation order is its project's contract once it is confirmed, and there is no way back (owner, 21 Dec 2026).
   The phone's form asks neither the project nor the payment terms, so a new order is saved as a draft here; a draft
   confirmed on the phone is asked about first. An install that is not in renovation mode keeps both as they were. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DOC = "TC-SO-2612-900";
const h = vi.hoisted(() => ({ isRenovation: true, sent: [] as Array<{ path: string; method: string; body: Record<string, unknown> }>, confirm: vi.fn(async (_opts: { title: string }) => true) }));

vi.mock("../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../vendor/scm/lib/authed-fetch")>()),
  authedFetch: vi.fn((path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") h.sent.push({ path, method, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    if (path === "/renovation-so-info/lists") return Promise.resolve({ ready: h.isRenovation, renovationMode: h.isRenovation, propertyTypes: [], layouts: [] });
    if (path === "/mfg-sales-orders/validate") return Promise.resolve({ problems: [] });
    if (path === "/mfg-sales-orders" && method === "POST") return Promise.resolve({ docNo: DOC });
    if (path === `/mfg-sales-orders/${DOC}/status`) return Promise.resolve({ salesOrder: { doc_no: DOC, status: "CONFIRMED" }, version: 2 });
    if (path === `/mfg-sales-orders/${DOC}/confirm-problems`) return Promise.resolve({ problems: [] });
    if (path === `/mfg-sales-orders/${DOC}`) return Promise.resolve({ salesOrder: draft, items: [] });
    return new Promise(() => undefined);
  }),
}));
vi.mock("../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => h.confirm, usePrompt: () => vi.fn() }));
vi.mock("../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => vi.fn() }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Owner", permissions: ["*"] }, can: () => true, pageAccess: () => "edit" }) }));
vi.mock("../vendor/scm/lib/auth", async (orig) => ({
  ...(await orig<typeof import("../vendor/scm/lib/auth")>()),
  useAuth: () => ({ staff: null, user: null }),
}));

import { MobileNewSO } from "./MobileNewSO";
import { MobileSODetail } from "./MobileSODetail";

const draft = {
  doc_no: DOC, status: "DRAFT", so_date: "2026-12-21", debtor_name: "Ada", phone: "+60123456789", version: 1, currency: "MYR",
  local_total_sen: 100_000, balance_sen: 100_000, has_children: false, downstream_fully_frozen: false,
};
const mount = (page: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{page}</QueryClientProvider>);

beforeEach(() => {
  h.isRenovation = true;
  h.sent = [];
  h.confirm.mockReset();
  h.confirm.mockResolvedValue(true);
});
afterEach(() => { cleanup(); localStorage.clear(); });

describe("a new order on the phone", () => {
  it("is saved as a draft when it is a renovation order, checked as one", async () => {
    const onSaved = vi.fn();
    mount(<MobileNewSO mode="new" openAddLine={false} onBack={() => undefined} onSaved={onSaved} />);
    await screen.findByText("Saved as a draft here. Add its project and payment schedule on the computer, then confirm it there.");
    expect(screen.queryByRole("button", { name: "Create Sales Order" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith(DOC));
    const asDraft = (path: string) => h.sent.filter((s) => s.path === path).map((s) => s.body.asDraft).at(-1);
    expect([asDraft("/mfg-sales-orders/validate"), asDraft("/mfg-sales-orders")]).toEqual([true, true]);
  });
  it("keeps both buttons elsewhere", async () => {
    h.isRenovation = false;
    mount(<MobileNewSO mode="new" openAddLine={false} onBack={() => undefined} />);
    expect(await screen.findByRole("button", { name: "Create Sales Order" })).toBeTruthy();
    expect(screen.queryByText(/Saved as a draft here/)).toBeNull();
  });
});

describe("confirming a draft on the phone", () => {
  const confirmIt = async () => {
    mount(<MobileSODetail docNo={DOC} onBack={() => undefined} onAddLine={() => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: "Create Sales Order" }));
  };
  const statusSent = () => h.sent.find((s) => s.path.endsWith("/status"))?.body.status;
  it("says first that a renovation draft becomes a contract for good", async () => {
    await confirmIt();
    await waitFor(() => expect(statusSent()).toBe("CONFIRMED"));
    expect(h.confirm.mock.calls[0]?.[0].title).toBe(`Confirm ${DOC}?`);
  });
  it("does nothing when the answer is no", async () => {
    h.confirm.mockResolvedValue(false);
    await confirmIt();
    await waitFor(() => expect(h.confirm).toHaveBeenCalled());
    expect(statusSent()).toBeUndefined();
  });
  it("asks nothing elsewhere", async () => {
    h.isRenovation = false;
    await confirmIt();
    await waitFor(() => expect(statusSent()).toBe("CONFIRMED"));
    expect(h.confirm).not.toHaveBeenCalled();
  });
});
