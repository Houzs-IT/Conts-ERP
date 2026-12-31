/* Conts: New Sales Order opened from an IR CRM quotation (user, 23 Dec 2026): filled, blocked while an item has no product,
   raised only on Create, and the quotation then told which order it became. Mounted for real; only the network is faked. */
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const DOC = "TC-SO-2612-900";
type Sent = { path: string; method: string; body: Record<string, unknown> & { renovation?: Record<string, unknown>; items?: Array<Record<string, unknown>> } };
const h = vi.hoisted(() => ({
  isRenovation: true,
  sent: [] as unknown[],
  events: [] as string[],
  created: {} as Record<string, unknown>,
  refused: [] as Array<{ code: string; message: string; field: string }>,
  answer: {} as unknown,
  projects: [] as unknown[],
  notify: vi.fn(async (_opts: { title: string; body?: unknown }): Promise<void> => undefined),
}));
const sent = h.sent as Sent[];


vi.mock("../../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: vi.fn((path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      h.sent.push({ path, method, body: JSON.parse(String(init?.body ?? "{}")) as unknown });
      h.events.push(`${method} ${path}`);
    }
    if (path === "/renovation-so-info/lists") return Promise.resolve({ ready: h.isRenovation, renovationMode: h.isRenovation, propertyTypes: [{ label: "Condominium", active: true }], layouts: [{ id: 1, label: "Studio", bedrooms: 0, bathrooms: 1, active: true }] });
    if (path === "/renovation/brands") return Promise.resolve({ brands: [{ brandId: 1, name: "Brand one", active: true, hasProfile: true }, { brandId: 2, name: "Brand two", active: true, hasProfile: true }] });
    if (path.startsWith("/renovation-so-info/projects?q=")) return Promise.resolve({ data: h.projects });
    if (path === "/renovation/terms") return Promise.resolve({ templates: [] });
    if (path === "/mfg-sales-orders/ir-quote/Q-ID") return Promise.resolve(h.answer);
    if (path === "/mfg-sales-orders/ir-quote/Q-ID/order") return Promise.resolve({ ok: true });
    if (path === "/mfg-sales-orders/validate") return Promise.resolve({ problems: h.refused });
    if (path === "/mfg-sales-orders" && method === "POST") return Promise.resolve({ docNo: DOC, ...h.created });
    if (path === `/mfg-sales-orders/${DOC}/payments`) return Promise.resolve({ ok: true });
    return new Promise(() => undefined);
  }),
}));
vi.mock("../../vendor/scm/components/SoLineCard", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/components/SoLineCard")>()),
  SoLineCard: ({ draft, onChange, searchHint }: { draft: { itemCode: string; description: string; unitPriceSen: number }; searchHint?: string; onChange: (patch: Record<string, unknown>) => void }) => (
    <div>
      <span>{draft.itemCode || "no product"} / {draft.description} / {draft.unitPriceSen} / {searchHint ?? ""}</span>
      {!draft.itemCode && <button type="button" onClick={() => onChange({ itemCode: "LAMP-9", unitPriceSen: 9_900 })}>Pick LAMP-9</button>}
    </div>
  ),
}));
vi.mock("../../vendor/scm/components/PaymentsTable", async (orig) => {
  const real = await orig<typeof import("../../vendor/scm/components/PaymentsTable")>();
  const PaymentsTable = ({ onChange }: { onChange: (drafts: unknown[]) => void }) => (
    <button type="button" onClick={() => onChange([{ ...real.newPaymentDraft(), amountSen: 50_000 }])}>Type a payment</button>
  );
  return { ...real, PaymentsTable };
});
/* The payments' safety copy is kept per signed-in person, and nobody is signed in here. */
vi.mock("../../lib/paymentRetryHandoff", async (orig) => ({ ...(await orig<object>()), writePaymentRetryHandoff: () => true }));
vi.mock("../../hooks/useBreadcrumbs", () => ({ useSetBreadcrumbs: () => undefined }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => h.notify }));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn(), usePrompt: () => vi.fn() }));
vi.mock("../../vendor/scm/components/PromptDialog", () => ({ usePrompt: () => vi.fn() }));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Owner", permissions: ["*"] }, can: () => true, pageAccess: () => "edit" }) }));
vi.mock("../../vendor/scm/lib/auth", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/auth")>()),
  useAuth: () => ({ staff: null, user: null }),
}));

import { SalesOrderNew } from "./SalesOrderNew";

const line = { code: "SOFA-1", quotedCode: "SOFA-1", name: "Sofa", description: "", qty: 2, uom: "UNIT", unitPriceSen: 10_000, itemGroup: "others", matched: true, source: "conts" };
const answer = (soDocNo: string | null = null) => ({
  soDocNo,
  quote: {
    quoteRef: "Q1", salesperson: "Ada", quoteDate: "2026-12-23", discountSen: 1_000, totalSen: 22_000, note: "",
    customer: { name: "Lim Mei Hua", phone: "0123456789", email: "", building: "Vista", unitNo: "A-1", address: "", propertyType: "Condominium", builtUpSqft: "900" },
    rooms: [{ name: "Living hall", lines: [line, { ...line, code: "", name: "Web lamp", qty: 1, unitPriceSen: 3_000, matched: false, source: "b2b" }] }],
  },
});
const mount = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={["/scm/sales-orders/new?irQuote=Q-ID"]}>
      <Routes>
        <Route path="/scm/sales-orders/new" element={<SalesOrderNew />} />
        <Route path="/scm/sales-orders/:docNo" element={<p>The saved order</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);
const press = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const orders = () => sent.filter((s) => s.path === "/mfg-sales-orders");

describe("New Sales Order from an IR CRM quotation", () => {
  beforeEach(() => { h.sent.length = 0; h.events.length = 0; h.refused = []; h.created = {}; h.isRenovation = true; h.notify.mockClear(); h.answer = answer(); h.projects = []; localStorage.clear(); });
  afterEach(cleanup);

  it("fills the customer and items, blocks Create until every item has a product, then raises one order at the quoted money", async () => {
    mount();
    expect(await screen.findByDisplayValue("Lim Mei Hua")).toBeTruthy();
    expect(screen.getByText(/SOFA-1 \/ Sofa \/ 10000/)).toBeTruthy();
    expect(screen.getByText(/1 item has no product here yet/)).toBeTruthy();
    expect(screen.getByText("No SKU in the ERP: Web lamp (1 x RM 30.00). Pick a product for it.").className).toContain("text-err");
    press(/^Create/);
    await waitFor(() => expect(h.notify).toHaveBeenCalled());
    expect(orders()).toHaveLength(0);

    press(/Pick LAMP-9/);
    expect(await screen.findByText(/LAMP-9 \/ Web lamp \/ 3000/)).toBeTruthy();
    expect(screen.queryByText(/No SKU in the ERP/)).toBeNull();
    press(/^Create/);
    expect(await screen.findByText("The saved order")).toBeTruthy();
    expect(orders()).toHaveLength(1);
    const items = orders()[0]!.body.items!;
    expect(items.map((i) => i.itemCode)).toEqual(["SOFA-1", "LAMP-9"]);
    expect(items.reduce((a, i) => a + Number(i.qty) * Number(i.unitPriceSen) - Number(i.discountSen), 0)).toBe(22_000);
    expect(sent.find((s) => s.path.endsWith("/ir-quote/Q-ID/order"))?.body).toEqual({ docNo: DOC });
  });
  it("fills the layout, and puts the order under the project the quotation names", async () => {
    const named = answer();
    h.answer = { ...named, quote: { ...named.quote, customer: { ...named.quote.customer, project: "Vista A-1", layout: "studio" } } };
    h.projects = [{ id: 7, code: "PRJ-7", name: "Vista A-1", customerName: "", customerPhone: "", customerEmail: "", salespersonId: "", salespersonName: "", address1: "", address2: "", state: "", city: "", postcode: "", country: "", salesLocation: "", siteAddress: "",
      building: "", unitNo: "", propertyType: "", layoutLabel: "", bedrooms: null, bathrooms: null, builtUpSqft: null, landAreaSqft: null, landSize: "", startDate: null, endDate: null }];
    mount();
    expect(await screen.findByText("PRJ-7")).toBeTruthy();
    expect((screen.getByLabelText(/^Layout/) as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Studio");
    expect(screen.getByDisplayValue("Lim Mei Hua")).toBeTruthy();
  });
  it("leaves the project to the person when none fits, the box already searching for it", async () => {
    const named = answer();
    h.answer = { ...named, quote: { ...named.quote, customer: { ...named.quote.customer, project: "Astrum" } } };
    mount();
    expect((await screen.findByPlaceholderText("Search project, building or customer") as HTMLInputElement).value).toBe("Astrum");
  });
  it("says so when the quotation is already an order", async () => {
    h.answer = answer("SO-1");
    mount();
    expect(await screen.findByText("SO-1")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("already sales order");
  });
});
