import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { fmtMoneySen } from "@2990s/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { detail } = vi.hoisted(() => ({ detail: vi.fn() }));

vi.mock("../../vendor/scm/lib/delivery-return-queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/delivery-return-queries")>()),
  useDeliveryReturnDetail: detail,
}));
vi.mock("../../vendor/scm/components/SoLineCard", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/components/SoLineCard")>()),
  SoLineCard: () => <div data-testid="line-card" />,
}));
vi.mock("../../hooks/useBreadcrumbs", () => ({ useSetBreadcrumbs: () => undefined }));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));
vi.mock("../../vendor/scm/components/ConfirmDialog", () => ({ useConfirm: () => vi.fn() }));
vi.mock("../../components/DataTable", () => ({ DataTable: () => <div data-testid="line-table" /> }));
vi.mock("../../components/doc-attachments/DocAttachments", () => ({
  DocAttachments: () => <div data-testid="attachments" />,
  LineFilesButton: () => null,
}));
vi.mock("../../components/scm-v2/PrintPreviewModal", () => ({
  PrintPreviewModal: () => null,
  useOpenPrintPreviewFromUrl: () => undefined,
  usePrintPreview: () => ({ openPreview: vi.fn(), close: vi.fn(), open: false, handlers: {} }),
}));
vi.mock("../../components/scm-v2/DocumentRelationshipMapModal", () => ({
  DocumentRelationshipMapModal: () => null,
  DocumentChoiceDialog: () => null,
}));
vi.mock("./sales-doc-relationship-map", () => ({
  useDrRelationshipMap: () => ({ nodes: [], onNodeClick: () => false, choice: null, closeChoice: vi.fn(), pickChoice: vi.fn() }),
}));
vi.mock("../../auth/AuthContext", () => ({ useAuth: () => ({ user: { id: 1, name: "Owner" }, can: () => true, pageAccess: () => "edit" }) }));
vi.mock("../../vendor/scm/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../vendor/scm/lib/auth")>()),
  useAuth: () => ({ staff: null, user: null }),
}));

import { DeliveryReturnDetail } from "./DeliveryReturnDetail";

const RETURN_NUMBER = "TC-DR-2610-001";
const OTHER_RETURN_NUMBER = "TC-DR-2610-002";
const REFUND_TEXT = fmtMoneySen(150000, "MYR");

const header = {
  id: "dr-1", return_number: RETURN_NUMBER, do_doc_no: "TC-DO-2610-001", delivery_order_id: "do-1", status: "RECEIVED",
  return_date: "2026-10-01", reason: "Wrong colour", debtor_code: "C1", debtor_name: "Ada Tan", salesperson_id: null,
  agent: null, phone: "+60123456789", email: "a@b.c", address1: "1 Jalan", customer_state: "Selangor",
  city: "Shah Alam", postcode: "40000", note: "Collect after lunch", local_total_sen: 150000, currency: "MYR",
};
const lines = [
  { id: "line-1", item_code: "SKU-1", description: "Sofa", uom: "UNIT", qty_returned: 1, unit_price_sen: 100000, discount_sen: 0, line_total_sen: 100000 },
  { id: "line-2", item_code: "SKU-2", description: "Stool", uom: "UNIT", qty_returned: 1, unit_price_sen: 50000, discount_sen: 0, line_total_sen: 50000 },
];

function AddressProbe() {
  return (
    <>
      <div data-testid="at">{useLocation().search}</div>
      <Link to={`/scm/delivery-returns/${OTHER_RETURN_NUMBER}?edit=1`}>Open the other return</Link>
    </>
  );
}

type Write = { url: string; method: string; body: Record<string, unknown> };
let writes: Write[];
let writeStatus: number;

beforeEach(() => {
  writes = [];
  writeStatus = 200;
  localStorage.setItem("auth:token", "test-token");
  vi.stubGlobal("alert", vi.fn());
  vi.stubGlobal("fetch", vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "GET") return new Promise(() => undefined);
    writes.push({ url: String(url), method, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
    const reply = writeStatus === 200 ? { ok: true } : { error: "return_locked" };
    return Promise.resolve(new Response(JSON.stringify(reply), { status: writeStatus, headers: { "content-type": "application/json" } }));
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("auth:token");
});

const mount = ({ search = "", status = header.status } = {}) => {
  const loaded = { deliveryReturn: { ...header, status }, items: lines };
  const otherLoaded = {
    deliveryReturn: { ...header, id: "dr-2", return_number: OTHER_RETURN_NUMBER, debtor_name: "Mei Wong" },
    items: [],
  };
  detail.mockImplementation((docRef: string) => ({
    data: docRef === OTHER_RETURN_NUMBER ? otherLoaded : loaded,
    isPending: false, isError: false, isFetching: false, error: null, refetch: vi.fn(),
  }));
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/scm/delivery-returns/${RETURN_NUMBER}${search}`]}>
        <AddressProbe />
        <Routes>
          <Route path="/scm/delivery-returns/:id" element={<DeliveryReturnDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
};

const press = (name: RegExp) => fireEvent.click(screen.getAllByRole("button", { name })[0]);
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const address = () => screen.getByTestId("at").textContent;
const formControls = () => document.querySelectorAll("input, textarea, select");

describe("one Delivery Return page", () => {
  it("the view shows the customer and the reason with no inputs, and sends no write", () => {
    mount();
    expect(screen.getAllByText("Ada Tan").length).toBeGreaterThan(0);
    expect(screen.getByText(/Wrong colour/)).toBeTruthy();
    expect(formControls()).toHaveLength(0);
    expect(writes).toEqual([]);
  });

  it("Edit switches the same page in place: the address gains ?edit=1, the customer name is an enabled input, attachments and refund stay", () => {
    mount();
    const attachments = screen.getByTestId("attachments");
    press(/^edit$/i);
    expect(address()).toBe("?edit=1");
    expect(field("Customer Name *").value).toBe("Ada Tan");
    expect(field("Customer Name *").disabled).toBe(false);
    expect(screen.getByTestId("attachments")).toBe(attachments);
    expect(screen.getAllByText(REFUND_TEXT).length).toBeGreaterThan(0);
  });

  it("Cancel goes back to the view and drops ?edit=1, and typed text is not kept on the next Edit", () => {
    mount();
    press(/^edit$/i);
    fireEvent.change(field("Customer Name *"), { target: { value: "Ben Lim" } });
    press(/^cancel$/i);
    expect(address()).toBe("");
    expect(formControls()).toHaveLength(0);
    press(/^edit$/i);
    expect(field("Customer Name *").value).toBe("Ada Tan");
  });

  it("text typed on one return is not carried to another return opened in edit", () => {
    mount({ search: "?edit=1" });
    fireEvent.change(field("Customer Name *"), { target: { value: "Ben Lim" } });
    fireEvent.click(screen.getByText("Open the other return"));
    expect(field("Customer Name *").value).toBe("Mei Wong");
  });

  it("a closed return (REFUNDED) opened with ?edit=1 shows no inputs and says it cannot be edited", () => {
    mount({ search: "?edit=1", status: "REFUNDED" });
    expect(formControls()).toHaveLength(0);
    expect(screen.getByText(/cannot be edited/)).toBeTruthy();
  });

  it("Save sends the header PATCH with the typed reason, then one PATCH per line, then returns to the view", async () => {
    mount({ search: "?edit=1" });
    fireEvent.change(field("Reason"), { target: { value: "Torn fabric" } });
    press(/^save$/i);
    await waitFor(() => expect(address()).toBe(""));
    expect(writes.map((write) => write.method)).toEqual(["PATCH", "PATCH", "PATCH"]);
    expect(writes[0].url).toMatch(/\/delivery-returns\/dr-1$/);
    expect(writes[0].body.reason).toBe("Torn fabric");
    expect(writes.slice(1).map((write) => write.url.split("/delivery-returns/")[1])).toEqual(["dr-1/items/line-1", "dr-1/items/line-2"]);
  });

  it("a refused header PATCH keeps the page in edit with the typed text and sends no line PATCH", async () => {
    writeStatus = 400;
    mount({ search: "?edit=1" });
    fireEvent.change(field("Reason"), { target: { value: "Torn fabric" } });
    press(/^save$/i);
    expect((await screen.findByRole("alert")).textContent).toContain("Save failed.");
    expect(address()).toBe("?edit=1");
    expect(field("Reason").value).toBe("Torn fabric");
    expect(writes).toHaveLength(1);
  });
});
