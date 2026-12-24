import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock("../vendor/scm/lib/authed-fetch", () => ({ authedFetch }));
vi.mock("../vendor/scm/components/NotifyDialog", () => ({ useNotify: () => vi.fn() }));

import { MobileConvertWizard } from "./MobileConvertWizard";

afterEach(cleanup);
beforeEach(() => { authedFetch.mockReset(); });

const wrap = (ui: React.ReactNode) => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
};

const SOFA = { fabricCode: "PC151-01", colourLabel: "Pearl", seatHeight: '24"', legHeight: '6"' };
const SOFA_SUMMARY = 'PC151-01 Pearl / SEAT 24" / LEG 6"';
const BEDFRAME = { fabricCode: "BF-01", colourLabel: "Sand", divanHeight: '10"', legHeight: '1"', gap: '2"' };
const BEDFRAME_SUMMARY = 'BF-01 Sand / DIVAN 10" + LEG 1" / GAP 2"';

const serve = (sourceKey: string, sources: unknown[], linesKey: string, lines: unknown) => {
  authedFetch.mockImplementation(async (url: string) => {
    if (url.startsWith(sourceKey)) return { [sourceKey === "/mfg-sales-orders?page=" ? "salesOrders" : "deliveryOrders"]: sources };
    if (url.startsWith(linesKey)) return lines;
    return {};
  });
};

describe("MobileConvertWizard — SO → DO", () => {
  it("prints each sofa module's variant summary under its name", async () => {
    serve(
      "/mfg-sales-orders?page=",
      [{ doc_no: "HC-SO-2608-001", status: "OPEN", debtor_name: "Walk-in" }],
      "/delivery-orders-mfg/deliverable-so-lines",
      {
        lines: [
          {
            soItemId: "sl-1", docNo: "HC-SO-2608-001", itemCode: "9028-1A(LHF)",
            description: "9028 SOFA", itemGroup: "sofa", variants: SOFA,
            qty: 2, remaining: 2, unitPriceSen: 0, debtorName: "Walk-in",
          },
          {
            soItemId: "sl-2", docNo: "HC-SO-2608-001", itemCode: "BF-CODY",
            description: "CODY BEDFRAME", itemGroup: "bedframe", variants: BEDFRAME,
            qty: 1, remaining: 1, unitPriceSen: 0, debtorName: "Walk-in",
          },
        ],
      },
    );

    wrap(
      <MobileConvertWizard
        target="do"
        initialSourceId="HC-SO-2608-001"
        onBack={() => {}}
        onCreated={() => {}}
      />,
    );

    expect(await screen.findByText(SOFA_SUMMARY)).toBeTruthy();
    expect(screen.getByText(BEDFRAME_SUMMARY)).toBeTruthy();
  });
});

describe("MobileConvertWizard — SO → PO", () => {
  it("prints the variant summary on the line being purchased", async () => {
    serve(
      "/mfg-sales-orders?page=",
      [{ doc_no: "HC-SO-2608-001", status: "OPEN", debtor_name: "Walk-in" }],
      "/mfg-purchase-orders/outstanding-so-items",
      {
        items: [{
          soItemId: "sl-1", soDocNo: "HC-SO-2608-001", itemCode: "9028-1A(LHF)",
          description: "9028 SOFA", itemGroup: "sofa", variants: SOFA,
          qty: 2, poQtyPicked: 0, remainingQty: 2, unitPriceSen: 0,
        }],
      },
    );

    wrap(
      <MobileConvertWizard
        target="po"
        initialSourceId="HC-SO-2608-001"
        onBack={() => {}}
        onCreated={() => {}}
      />,
    );

    expect(await screen.findByText(SOFA_SUMMARY)).toBeTruthy();
  });

  it("asks for the picked SO only and reads every page of its lines", async () => {
    const line = (id: string, description: string) => ({
      soItemId: id, soDocNo: "HC-SO-2608-001", itemCode: id, description, itemGroup: "mattress", variants: {},
      qty: 1, poQtyPicked: 0, remainingQty: 1, unitPriceSen: 0,
    });
    authedFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/mfg-sales-orders?page=")) return { salesOrders: [{ doc_no: "HC-SO-2608-001", status: "OPEN" }] };
      if (url.startsWith("/mfg-purchase-orders/outstanding-so-items")) {
        return url.includes("cursor=")
          ? { items: [line("l-2", "SECOND PAGE LINE")], nextCursor: null }
          : { items: [line("l-1", "FIRST PAGE LINE")], nextCursor: "c1" };
      }
      return {};
    });

    wrap(<MobileConvertWizard target="po" initialSourceId="HC-SO-2608-001" onBack={() => {}} onCreated={() => {}} />);

    expect(await screen.findByText("SECOND PAGE LINE")).toBeTruthy();
    expect(screen.getByText("FIRST PAGE LINE")).toBeTruthy();
    const lineCalls = authedFetch.mock.calls.map((c) => String(c[0])).filter((u) => u.startsWith("/mfg-purchase-orders/outstanding-so-items"));
    expect(lineCalls).toHaveLength(2);
    for (const u of lineCalls) {
      expect(u).toContain("docNo=HC-SO-2608-001");
      expect(u).toContain("limit=");
    }
    expect(lineCalls[1]).toContain("cursor=c1");
  });
});

describe("MobileConvertWizard — DO → SI", () => {
  it("prints the variant summary on the line being invoiced", async () => {
    serve(
      "/delivery-orders-mfg?page=",
      [{ id: "do-1", do_number: "HC-DO-2608-001", status: "DELIVERED", debtor_name: "Walk-in" }],
      "/sales-invoices/invoiceable-do-lines",
      {
        lines: [{
          doItemId: "dl-1", doNumber: "HC-DO-2608-001", itemCode: "9028-1A(RHF)",
          description: "9028 SOFA", itemGroup: "sofa", variants: SOFA,
          remaining: 1, unitPriceSen: 0, debtorName: "Walk-in",
        }],
      },
    );

    wrap(
      <MobileConvertWizard
        target="si"
        initialSourceId="do-1"
        onBack={() => {}}
        onCreated={() => {}}
      />,
    );

    expect(await screen.findByText(SOFA_SUMMARY)).toBeTruthy();
  });
});

describe("MobileConvertWizard — PO → GRN", () => {
  it("prints the variant summary on the line being received", async () => {
    authedFetch.mockImplementation(async (url: string) => {
      if (url.startsWith("/mfg-purchase-orders?page=")) {
        return {
          purchaseOrders: [{
            id: "po-1", po_number: "HC-PO-2608-001", status: "SUBMITTED",
            po_date: "2026-08-17", total_sen: 0,
            supplier: { id: "sup-1", code: "400-H004", name: "HOOKKA INDUSTRIES SDN. BHD." },
          }],
        };
      }
      if (url.startsWith("/grns/outstanding-po-items")) {
        return {
          items: [{
            poItemId: "poi-1", poId: "po-1", poDocNo: "HC-PO-2608-001", supplierId: "sup-1",
            itemCode: "9028-1NA", supplierSku: null, description: "9028 SOFA",
            itemGroup: "sofa", variants: SOFA,
            qty: 3, receivedQty: 0, remainingQty: 3, unitPriceSen: 0,
            deliveryDate: null, warehouseLocationId: "wh-1",
          }],
        };
      }
      return {};
    });

    wrap(
      <MobileConvertWizard target="grn" onBack={() => {}} onCreated={() => {}} />,
    );

    await userEvent.click(await screen.findByText("HC-PO-2608-001"));

    expect(await screen.findByText(SOFA_SUMMARY)).toBeTruthy();
  });
});
