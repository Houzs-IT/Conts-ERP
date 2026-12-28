import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { convertToLink } from "../../lib/convertScope";

const { invoiceableDoLines, deliverableSoLines, outstandingGrnItems, returnableDoLines } = vi.hoisted(() => ({
  invoiceableDoLines: vi.fn(),
  deliverableSoLines: vi.fn(),
  outstandingGrnItems: vi.fn(),
  returnableDoLines: vi.fn(),
}));

vi.mock("./SoLineStatus", () => ({ useSoLineStatus: () => ({}), SoLineStatusCell: () => null, soLineStatusText: () => "" }));
vi.mock("../../vendor/scm/lib/sales-invoice-queries", () => ({
  useInvoiceableDoLines: invoiceableDoLines,
}));
vi.mock("../../vendor/scm/lib/delivery-return-queries", () => ({
  useReturnableDoLines: returnableDoLines,
}));
const pagedCalls: Array<{ q: string; enabled: boolean | undefined }> = [];
const forDocsCalls: string[][] = [];
vi.mock("../../vendor/scm/lib/delivery-order-queries", () => ({
  useDeliverableSoLines: deliverableSoLines,
  useDeliverableSoLinesForDocs: (docNos: string[]) => {
    forDocsCalls.push([...docNos]);
    const r = deliverableSoLines() as { data: Array<{ docNo: string }> };
    return { ...r, isFetching: false, data: r.data.filter((l) => docNos.includes(l.docNo)) };
  },
  useDeliverableSoLinesPaged: (q: string, opts: { enabled?: boolean }) => {
    pagedCalls.push({ q, enabled: opts.enabled });
    const r = deliverableSoLines() as { data: unknown[] };
    return {
      ...r, isFetching: false, data: { pages: [{ lines: r.data, nextCursor: null, pageSize: 100 }] },
      fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false,
    };
  },
}));
vi.mock("../../vendor/scm/lib/suppliers-queries", () => ({
  useOutstandingGrnItems: (opts: { grnIds?: string[]; enabled?: boolean } = {}) => {
    const r = outstandingGrnItems() as { data: { items: Array<{ grnId: string }>; truncated: boolean } };
    const ids = opts.grnIds ?? [];
    return { ...r, isFetching: false, data: { ...r.data, items: r.data.items.filter((l) => ids.includes(l.grnId)) } };
  },
  useOutstandingGrnItemsPaged: () => {
    const r = outstandingGrnItems() as { data: { items: unknown[] } };
    return {
      ...r, isFetching: false, data: { pages: [{ items: r.data.items, nextCursor: null, pageSize: 100 }] },
      fetchNextPage: vi.fn(), hasNextPage: false, isFetchingNextPage: false, isFetchNextPageError: false,
    };
  },
}));
vi.mock("../../vendor/scm/components/NotifyDialog", () => ({
  useNotify: () => vi.fn(),
}));

import { SalesInvoiceFromDo } from "./SalesInvoiceFromDo";
import { DeliveryReturnFromDo } from "./DeliveryReturnFromDo";
import { DeliveryOrderFromSo } from "./DeliveryOrderFromSo";
import { PurchaseInvoiceFromGrn } from "./PurchaseInvoiceFromGrn";

afterEach(cleanup);

const at = (url: string, node: React.ReactNode) =>
  render(<MemoryRouter initialEntries={[url]}>{node}</MemoryRouter>);

const loaded = <T,>(data: T) => ({ data, isLoading: false, isError: false });

const doLine = (over: Record<string, unknown>) => ({
  doItemId: "x", deliveryOrderId: "do-1", doNumber: "HC-DO-0001",
  debtorCode: "C1", debtorName: "Ada", itemCode: "MAT-1", itemGroup: "mattress",
  description: "Mattress", description2: null, uom: "UNIT",
  delivered: 5, invoiced: 0, returned: 0, remaining: 5,
  unitPriceSen: 10000, unitCostSen: 5000, discountSen: 0, variants: null,
  ...over,
});

const TWO_DOS = [
  doLine({ doItemId: "i-1", deliveryOrderId: "do-1", doNumber: "HC-DO-0001" }),
  doLine({ doItemId: "i-2", deliveryOrderId: "do-2", doNumber: "HC-DO-0002" }),
];

describe('DO → SI: "Transfer to Sales Invoice" lands on the note you came from', () => {
  it("shows only the scoped Delivery Order, not the whole company's", () => {
    invoiceableDoLines.mockReturnValue(loaded(TWO_DOS));
    at(convertToLink("doToSi", "do-1"), <SalesInvoiceFromDo />);
    expect(screen.getAllByText("HC-DO-0001").length).toBeGreaterThan(0);
    expect(screen.queryByText("HC-DO-0002")).toBeNull();
  });

  it("pre-ticks the scoped note so the screen is a draft, not a search", () => {
    invoiceableDoLines.mockReturnValue(loaded(TWO_DOS));
    at(convertToLink("doToSi", "do-1"), <SalesInvoiceFromDo />);
    expect(screen.getByText(/Continue with 1 line/)).toBeTruthy();
  });

  it("no parameter still opens the FULL picker", () => {
    invoiceableDoLines.mockReturnValue(loaded(TWO_DOS));
    at("/scm/sales-invoices/from-do", <SalesInvoiceFromDo />);
    expect(screen.getAllByText("HC-DO-0001").length).toBeGreaterThan(0);
    expect(screen.getAllByText("HC-DO-0002").length).toBeGreaterThan(0);
    expect(screen.getByText(/Pick at least 1 line/)).toBeTruthy();
  });

  it("a parameter it cannot act on is shown, never dropped", () => {
    invoiceableDoLines.mockReturnValue(loaded(TWO_DOS));
    at("/scm/sales-invoices/from-do?do=do-1", <SalesInvoiceFromDo />);
    expect(screen.getByRole("alert").textContent).toContain('"do"');
    expect(screen.getAllByText("HC-DO-0002").length).toBeGreaterThan(0);
  });
});

describe('DO → DR: "Transfer to Delivery Return" lands on the note you came from', () => {
  it("shows only the scoped Delivery Order, not the whole company's", () => {
    returnableDoLines.mockReturnValue(loaded(TWO_DOS));
    at(convertToLink("doToDr", "do-1"), <DeliveryReturnFromDo />);
    expect(screen.getAllByText("HC-DO-0001").length).toBeGreaterThan(0);
    expect(screen.queryByText("HC-DO-0002")).toBeNull();
  });

  it("pre-ticks the scoped note so the screen is a draft, not a search", () => {
    returnableDoLines.mockReturnValue(loaded(TWO_DOS));
    at(convertToLink("doToDr", "do-1"), <DeliveryReturnFromDo />);
    expect(screen.getByText(/Continue with 1 line/)).toBeTruthy();
  });

  it("no parameter still opens the FULL picker", () => {
    returnableDoLines.mockReturnValue(loaded(TWO_DOS));
    at("/scm/delivery-returns/from-do", <DeliveryReturnFromDo />);
    expect(screen.getAllByText("HC-DO-0001").length).toBeGreaterThan(0);
    expect(screen.getAllByText("HC-DO-0002").length).toBeGreaterThan(0);
    expect(screen.getByText(/Pick at least 1 line/)).toBeTruthy();
  });

  it("a parameter it cannot act on is shown, never dropped", () => {
    returnableDoLines.mockReturnValue(loaded(TWO_DOS));
    at("/scm/delivery-returns/from-do?do=do-1", <DeliveryReturnFromDo />);
    expect(screen.getByRole("alert").textContent).toContain('"do"');
    expect(screen.getAllByText("HC-DO-0002").length).toBeGreaterThan(0);
  });
});

const soLine = (over: Record<string, unknown>) => ({
  soItemId: "x", docNo: "HC-SO-0001", debtorCode: "C1", debtorName: "Ada",
  itemCode: "MAT-1", itemGroup: "mattress", description: "Mattress", description2: null,
  uom: "UNIT", qty: 5, unitPriceSen: 10000, unitCostSen: 5000, discountSen: 0,
  variants: null, delivered: 0, returned: 0, remaining: 5,
  ...over,
});

const TWO_SOS = [
  soLine({ soItemId: "s-1", docNo: "HC-SO-0001" }),
  soLine({ soItemId: "s-2", docNo: "HC-SO-0002" }),
];

describe('SO → DO: "Deliver" lands on the order you came from', () => {
  it("shows only the scoped Sales Order", () => {
    deliverableSoLines.mockReturnValue(loaded(TWO_SOS));
    at(convertToLink("soToDo", "HC-SO-0001"), <DeliveryOrderFromSo />);
    expect(screen.getAllByText("HC-SO-0001").length).toBeGreaterThan(0);
    expect(screen.queryByText("HC-SO-0002")).toBeNull();
  });

  it("pre-ticks it", () => {
    deliverableSoLines.mockReturnValue(loaded(TWO_SOS));
    at(convertToLink("soToDo", "HC-SO-0001"), <DeliveryOrderFromSo />);
    expect(screen.getByText(/Continue with 1 line/)).toBeTruthy();
  });

  it("leaves a line that is not READY unticked (BUG-59)", () => {
    deliverableSoLines.mockReturnValue(loaded([
      soLine({ soItemId: "s-1", notReady: null }),
      soLine({ soItemId: "s-3", itemCode: "AERO-MP", notReady: { status: "PENDING", reason: "No stock has been set aside for this line yet." } }),
    ]));
    at(convertToLink("soToDo", "HC-SO-0001"), <DeliveryOrderFromSo />);
    expect(screen.getByText(/Continue with 1 line/)).toBeTruthy();
  });

  it("no parameter still opens the FULL picker", () => {
    deliverableSoLines.mockReturnValue(loaded(TWO_SOS));
    at("/scm/delivery-orders/from-so", <DeliveryOrderFromSo />);
    expect(screen.getAllByText("HC-SO-0002").length).toBeGreaterThan(0);
  });

  it("from one order, only that order is asked of the server and the paged list stays off", () => {
    deliverableSoLines.mockReturnValue(loaded(TWO_SOS));
    forDocsCalls.length = 0; pagedCalls.length = 0;
    at(convertToLink("soToDo", "HC-SO-0001"), <DeliveryOrderFromSo />);
    expect(forDocsCalls.at(-1)).toEqual(["HC-SO-0001"]);
    expect(pagedCalls.every((c) => c.enabled === false)).toBe(true);
  });

  it("the full picker reads pages and searches on the server", () => {
    deliverableSoLines.mockReturnValue(loaded(TWO_SOS));
    pagedCalls.length = 0;
    at("/scm/delivery-orders/from-so", <DeliveryOrderFromSo />);
    expect(pagedCalls.at(-1)).toEqual({ q: "", enabled: true });
    expect(screen.getByLabelText("Search deliverable SO lines")).toBeTruthy();
  });

  it("the OLD spelling is reported, not silently honoured", () => {
    deliverableSoLines.mockReturnValue(loaded(TWO_SOS));
    at("/scm/delivery-orders/from-so?so=HC-SO-0001", <DeliveryOrderFromSo />);
    expect(screen.getByRole("alert").textContent).toContain('"so"');
  });
});

const grnLine = (over: Record<string, unknown>) => ({
  grnItemId: "x", grnId: "grn-1", grnDocNo: "HC-GR-0001",
  supplierId: "sup-1", supplierName: "Acme", supplierCode: "ACME", poDocNo: null,
  receivedAt: "2026-08-01", currency: "MYR", exchangeRate: 1,
  itemCode: "MAT-1", itemGroup: "mattress", description: "Mattress",
  variants: null, remaining: 5, unitPriceSen: 10000,
  ...over,
});

const TWO_GRNS = [
  grnLine({ grnItemId: "g-1", grnId: "grn-1", grnDocNo: "HC-GR-0001" }),
  grnLine({ grnItemId: "g-2", grnId: "grn-2", grnDocNo: "HC-GR-0002" }),
];

describe('GRN → PI: "Transfer to Purchase Invoice" lands on the note you came from', () => {
  it("shows only the scoped note", () => {
    outstandingGrnItems.mockReturnValue(loaded({ items: TWO_GRNS, truncated: false }));
    at(convertToLink("grnToPi", "grn-1"), <PurchaseInvoiceFromGrn />);
    expect(screen.getAllByText("HC-GR-0001").length).toBeGreaterThan(0);
    expect(screen.queryByText("HC-GR-0002")).toBeNull();
  });

  it("pre-ticks it", () => {
    outstandingGrnItems.mockReturnValue(loaded({ items: TWO_GRNS, truncated: false }));
    at(convertToLink("grnToPi", "grn-1"), <PurchaseInvoiceFromGrn />);
    expect(screen.getByText(/Continue with 1 line/)).toBeTruthy();
  });

  it("no parameter still opens the FULL picker", () => {
    outstandingGrnItems.mockReturnValue(loaded({ items: TWO_GRNS, truncated: false }));
    at("/scm/purchase-invoices/from-grn", <PurchaseInvoiceFromGrn />);
    expect(screen.getAllByText("HC-GR-0002").length).toBeGreaterThan(0);
  });

  it("the OLD spelling is reported, not silently honoured", () => {
    outstandingGrnItems.mockReturnValue(loaded({ items: TWO_GRNS, truncated: false }));
    at("/scm/purchase-invoices/from-grn?grn=grn-1", <PurchaseInvoiceFromGrn />);
    expect(screen.getByRole("alert").textContent).toContain('"grn"');
  });
});
