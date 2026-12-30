/* The phone's order page (owner, 29 Dec 2026): money paid in AutoCount before go-live is in Paid, off Balance, and on a
   row of its own, counted with the others, so the list adds up to Paid. */
import { cleanup, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";

const DOC = "TC-SO-2608-910";
const h = vi.hoisted(() => ({ order: {} as Record<string, unknown> }));

vi.mock("../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../vendor/scm/lib/authed-fetch")>()),
  authedFetch: vi.fn((path: string) => {
    if (path === `/mfg-sales-orders/${DOC}`) return Promise.resolve({ salesOrder: h.order, items: [] });
    if (path === `/mfg-sales-orders/${DOC}/payments`) return Promise.resolve({ payments: [{ id: "p1", so_doc_no: DOC, paid_at: "2026-12-02", method: "cash", amount_sen: 50_000, version: 1, created_at: "2026-12-02T02:00:00Z" }] });
    return new Promise(() => undefined);
  }),
}));
vi.mock("../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn(), usePrompt: () => vi.fn() }));
vi.mock("../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => vi.fn() }));
vi.mock("../auth/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Owner", permissions: ["*"] }, can: () => true, pageAccess: () => "edit" }) }));
vi.mock("../vendor/scm/lib/auth", async (orig) => ({
  ...(await orig<typeof import("../vendor/scm/lib/auth")>()),
  useAuth: () => ({ staff: null, user: null }),
}));

import { MobileSODetail } from "./MobileSODetail";

const order = {
  doc_no: DOC, status: "RENO_CONFIRMED", so_kind: "RENOVATION", so_date: "2026-08-05", debtor_name: "Ada", version: 1, currency: "MYR",
  local_total_sen: 200_000, has_children: false, downstream_fully_frozen: false,
};
const open = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MobileSODetail docNo={DOC} onBack={() => undefined} onAddLine={null} />
  </QueryClientProvider>,
);
const besidePayments = () => screen.getByText("Payments").parentElement?.querySelector(".card-sub")?.textContent;

afterEach(() => { cleanup(); localStorage.clear(); });

it("lists it with the payments and counts it", async () => {
  h.order = { ...order, paid_sen_total: 80_000, balance_sen: 120_000, paid_before_golive_sen: 30_000, paid_on_invoices_sen: 0 };
  open();
  expect(await screen.findByText("Paid before go-live")).toBeTruthy();
  expect(await screen.findByText("Cash")).toBeTruthy();
  expect(besidePayments()).toBe("2");
});

it("gives each AutoCount receipt its own row, with its date and number, where they are known", async () => {
  h.order = { ...order, paid_sen_total: 80_000, balance_sen: 120_000, paid_before_golive_sen: 30_000, paid_on_invoices_sen: 0, paid_before_golive_receipts: [
    { received_on: "2026-08-20", receipt_no: "OR-009001", method: null, amount_sen: 20_000 }, { received_on: "2026-10-05", receipt_no: "OR-009002", method: "Bank", amount_sen: 10_000 },
  ] };
  open();
  expect(await screen.findByText("20/08/2026 · AutoCount receipt OR-009001")).toBeTruthy();
  expect(screen.getByText("05/10/2026 · AutoCount receipt OR-009002 · Bank")).toBeTruthy();
  expect(await screen.findByText("Cash")).toBeTruthy();
  expect(besidePayments()).toBe("3");
});

it("says nothing about it on an order with none", async () => {
  h.order = { ...order, paid_sen_total: 50_000, balance_sen: 150_000, paid_before_golive_sen: 0, paid_on_invoices_sen: 0 };
  open();
  expect(await screen.findByText("Cash")).toBeTruthy();
  expect(screen.queryByText("Paid before go-live")).toBeNull();
  expect(besidePayments()).toBe("1");
});
