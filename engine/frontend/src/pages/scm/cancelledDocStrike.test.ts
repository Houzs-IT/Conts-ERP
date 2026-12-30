import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { cancelledDocNoClass, cancelledRowClass, isCancelledDocStatus } from "../../lib/scm";

// Owner 2026-10-06: 「全系统 - Cancelled bill 我要有横线的」. A cancelled document's
// NUMBER is struck through on every list, the way the Purchase Orders list
// already did it, and the row is faded. Six lists had it, seventeen did not,
// and the mobile card only faded. One predicate (isCancelledDocStatus), two
// class helpers (lib/scm), two CSS rules (index.css dt-row-cancelled /
// dt-cancel-strike). This enumerates every document list so a new one, or a
// rewrite of an old one, cannot quietly drop the treatment.

const SRC = resolve(__dirname, "../..");

/* Every desktop list that shows document rows with a cancelled state. Adding a
   document list means adding it here. */
const DOCUMENT_LISTS = [
  "pages/scm/MfgSalesOrdersList.tsx",
  "pages/scm/MfgDeliveryOrdersList.tsx",
  "pages/scm/SalesInvoicesList.tsx",
  "pages/scm/PurchaseOrdersList.tsx",
  "pages/scm/GoodsReceivedList.tsx",
  "pages/scm/PurchaseInvoicesList.tsx",
  "pages/scm/PurchaseReturnsList.tsx",
  "pages/scm/DeliveryReturnsList.tsx",
  "pages/scm/ConsignmentOrders.tsx",
  "pages/scm/ConsignmentNotes.tsx",
  "pages/scm/ConsignmentReturns.tsx",
  "pages/scm/PurchaseConsignmentOrders.tsx",
  "pages/scm/PurchaseConsignmentReceives.tsx",
  "pages/scm/PurchaseConsignmentReturns.tsx",
  "pages/scm/StockTakesList.tsx",
  "pages/scm/StockTransfersList.tsx",
  "pages/scm/PaymentVouchers.tsx",
  "pages/scm/CreditNotes.tsx",
  "pages/scm/DepositInvoices.tsx",
  "pages/scm/ApInvoices.tsx",
  "pages/scm/Receipts.tsx",
  "pages/scm/DpOrders.tsx",
];

const STRIKE = /dt-cancel-strike|cancelledDocNoClass\(/;
const ROW = /dt-row-cancelled|cancelledRowClass\(/;

describe("a cancelled document number is struck through on every list", () => {
  it("the predicate reads every spelling the backends use for cancelled", () => {
    for (const s of ["CANCELLED", "cancelled", "Cancelled", "cancel", "VOID", "Voided"]) {
      expect(isCancelledDocStatus(s), s).toBe(true);
    }
    for (const s of ["POSTED", "DRAFT", "COMPLETED", "", null, undefined]) {
      expect(isCancelledDocStatus(s), String(s)).toBe(false);
    }
  });

  it("the helpers resolve to the two index.css classes and to nothing otherwise", () => {
    expect(cancelledRowClass("CANCELLED")).toBe("dt-row-cancelled");
    expect(cancelledDocNoClass("CANCELLED")).toBe("dt-cancel-strike");
    expect(cancelledRowClass("POSTED")).toBeUndefined();
    expect(cancelledDocNoClass("POSTED")).toBeUndefined();
    const css = readFileSync(resolve(SRC, "index.css"), "utf8");
    expect(css).toMatch(/\.dt-cancel-strike\s*\{[^}]*line-through/);
    expect(css).toMatch(/\.dt-row-cancelled/);
  });


  for (const file of DOCUMENT_LISTS) {
    it(`${file} strikes the cancelled number and fades the row`, () => {
      const src = readFileSync(resolve(SRC, file), "utf8");
      expect(src, `${file}: the document-number cell does not carry dt-cancel-strike`).toMatch(STRIKE);
      expect(src, `${file}: the row does not carry dt-row-cancelled`).toMatch(ROW);
    });
  }

});
