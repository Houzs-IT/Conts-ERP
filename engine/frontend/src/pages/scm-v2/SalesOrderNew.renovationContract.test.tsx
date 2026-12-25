/* Conts: a live renovation order becomes its project's contract as it is saved (owner, 21 Dec 2026). The page therefore
   sends what the contract needs (the project, the payment terms, the price), starts the terms on the brand of the project,
   and says so when the order stayed an ordinary one. Mounted for real; only the network and the line's card are faked. */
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
  notify: vi.fn(async (_opts: { title: string; body?: unknown }): Promise<void> => undefined),
}));
const sent = h.sent as Sent[];

const project = {
  id: 7, code: "RN-1", name: "Vista A-10-5", brand: "Brand two", customerName: "Ada", customerPhone: "0100000000", customerEmail: "", salespersonId: "S1", salespersonName: "Sales One",
  address1: "A-10-5", address2: "Jalan Vista", state: "Selangor", city: "Shah Alam", postcode: "40000", country: "Malaysia", salesLocation: "", siteAddress: "", building: "Vista", unitNo: "A-10-5",
  propertyType: "Condominium", layoutLabel: "Studio", bedrooms: 0, bathrooms: 1, builtUpSqft: 500, landAreaSqft: null, landSize: "", startDate: null, endDate: null,
};
const term = (id: string, name: string, brandId: number, ...bps: number[]) => ({
  id, kind: "CUSTOMER", name, brandId, isDefault: true, active: true, lines: bps.map((pctBp, i) => ({ seq: i + 1, label: `Stage ${i + 1}`, pctBp, description: "", stageCode: null, trigger: "stage_start" })),
});

vi.mock("../../vendor/scm/lib/authed-fetch", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/lib/authed-fetch")>()),
  authedFetch: vi.fn((path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method !== "GET") {
      h.sent.push({ path, method, body: JSON.parse(String(init?.body ?? "{}")) as unknown });
      h.events.push(`${method} ${path}`);
    }
    if (path === "/renovation-so-info/lists") return Promise.resolve({ ready: h.isRenovation, renovationMode: h.isRenovation, propertyTypes: [{ label: "Condominium", active: true }], layouts: [{ label: "Studio", bedrooms: 0, bathrooms: 1, active: true }] });
    if (path === "/renovation-so-info/projects/7") return Promise.resolve({ project });
    if (path === "/renovation/brands") return Promise.resolve({ brands: [{ brandId: 1, name: "Brand one", active: true, hasProfile: true }, { brandId: 2, name: "Brand two", active: true, hasProfile: true }] });
    if (path === "/renovation/terms") return Promise.resolve({ templates: [term("one", "Terms one", 1, 2000, 8000), term("two", "Terms two", 2, 1000, 9000)] });
    if (path === "/mfg-sales-orders/validate") return Promise.resolve({ problems: h.refused });
    if (path === "/mfg-sales-orders" && method === "POST") return Promise.resolve({ docNo: DOC, ...h.created });
    if (path === `/mfg-sales-orders/${DOC}/payments`) return Promise.resolve({ ok: true });
    return new Promise(() => undefined);
  }),
}));
vi.mock("../../vendor/scm/components/SoLineCard", async (orig) => ({
  ...(await orig<typeof import("../../vendor/scm/components/SoLineCard")>()),
  SoLineCard: ({ onChange }: { onChange: (patch: Record<string, unknown>) => void }) => (
    <button type="button" onClick={() => onChange({ itemCode: "RN-WARDROBE", description: "Wardrobe", itemGroup: "others", uom: "UNIT", qty: 2, unitPriceSen: 450_000, discountSen: 10_000 })}>Fill the line</button>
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

const mount = (query = "?projectId=7") => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter initialEntries={[`/scm/sales-orders/new${query}`]}>
      <Routes>
        <Route path="/scm/sales-orders/new" element={<SalesOrderNew />} />
        <Route path="/scm/sales-orders/:docNo" element={<p>The saved order</p>} />
      </Routes>
    </MemoryRouter>
  </QueryClientProvider>,
);
const termChoice = () => screen.findByLabelText<HTMLSelectElement>("Payment schedule");
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const order = () => sent.find((s) => s.path === "/mfg-sales-orders")?.body;

beforeEach(() => {
  h.isRenovation = true;
  h.sent.length = 0;
  h.events.length = 0;
  h.created = { termsSaved: true, contract: { signed: true, payments: { ok: true, payments: [] }, posting: { status: "posted" } } };
  h.refused = [];
  h.notify.mockReset();
  h.notify.mockResolvedValue(undefined);
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => undefined)));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); sessionStorage.clear(); });

describe("New Sales Order on a renovation install", () => {
  it("starts the payment terms on the brand of the project, and sends them with the project and the price", async () => {
    mount();
    await waitFor(async () => expect((await termChoice()).value).toBe("two"));
    fireEvent.click(await screen.findByRole("button", { name: "Fill the line" }));
    press("Create Sales Order");
    await screen.findByText("The saved order");
    const checked = sent.filter((s) => s.path.endsWith("/validate")).at(-1)?.body;
    expect(checked?.items?.[0]).toMatchObject({ itemCode: "RN-WARDROBE", qty: 2, unitPriceSen: 450_000, discountSen: 10_000 });
    for (const body of [checked, order()]) {
      expect(body?.renovation).toMatchObject({ projectId: 7, instalments: [{ seq: 1, pctBp: 1000 }, { seq: 2, pctBp: 9000 }] });
    }
    expect(order()?.asDraft).toBeUndefined();
    expect(h.notify).not.toHaveBeenCalled();
    /* Saved with the order: the page does not send the terms a second time. */
    expect(h.events.filter((e) => e.includes("instalments"))).toEqual([]);
  });

  it("marks the project and shows what is missing when it is saved without one", async () => {
    h.refused = [{ code: "project_required", message: "Project is required.", field: "Project" }];
    mount("");
    expect((await termChoice()).selectedOptions.item(0)?.textContent).toBe("Choose...");
    press("Create Sales Order");
    await waitFor(() => expect(h.notify).toHaveBeenCalled());
    expect(order()).toBeUndefined();
    expect(sent.filter((s) => s.path.endsWith("/validate")).at(-1)?.body.renovation).toMatchObject({ projectId: null, instalments: [] });
  });

  it("a draft goes without any of it", async () => {
    h.created = {};
    mount("");
    await termChoice();
    press("Save as Draft");
    await screen.findByText("The saved order");
    expect(order()?.asDraft).toBe(true);
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("says why an order stayed an ordinary one, once its payment is on its way", async () => {
    h.created = { termsSaved: true, contract: { signed: false, reason: "It is dated before go-live, so AutoCount may have booked it already." } };
    mount();
    await waitFor(async () => expect((await termChoice()).value).toBe("two"));
    h.notify.mockImplementation(async (opts) => { h.events.push(opts.title); });
    fireEvent.click(await screen.findByRole("button", { name: "Fill the line" }));
    press("Type a payment");
    press("Create Sales Order");
    await screen.findByText("The saved order");
    expect(h.events.filter((e) => !e.endsWith("/validate"))).toEqual(["POST /mfg-sales-orders", `POST /mfg-sales-orders/${DOC}/payments`, `${DOC} is saved, but it is not a contract yet`]);
  });
});

it("an install without renovation projects shows no payment terms and sends none", async () => {
  h.isRenovation = false;
  h.created = {};
  mount("");
  fireEvent.click(await screen.findByRole("button", { name: "Fill the line" }));
  expect(screen.queryByLabelText("Payment schedule")).toBeNull();
  press("Save as Draft");
  await screen.findByText("The saved order");
  expect(order()?.renovation).toBeUndefined();
});
