/* A request booked as two AP invoices (finance, 24 Dec 2026), one of them cancelled: the form for the missing one. */
import { expect, test } from "vitest";
import { billsOf, secondBillPrefill } from "./PaymentRequests";
import type { PaymentRequest, RequestBill } from "./claimsQueries";

const bill = (id: string): RequestBill => ({ id, invoiceNumber: id, status: "POSTED", provisional: false, totalSen: 50_000, paidSen: 0 });
const request = { id: "Q1", requestNo: "PRQ-1", type: "PAYMENT", supplierId: "S1", payeeName: "A&A", wantedOn: null, note: null, amountSen: 50_000, status: "SUBMITTED", files: [], vouchers: [],
  lines: [{ id: "L1", department: "supply", unitId: null, maintenanceIssueId: null, projectId: 7, accountCode: "900-A001", amountSen: 50_000, description: "A" }],
  apInvoice: bill("API-1"), splitInvoices: [bill("API-1")], askedAmountSen: 97_000,
  askedLines: [{ department: "supply", unitId: "U1", projectId: 7, amountSen: 97_000, description: "Inspection" }] } as unknown as PaymentRequest;

test("what was asked less what the standing bill comes to, on the project and unit first asked", () => {
  expect(secondBillPrefill(request)).toMatchObject({ id: "Q1", second: { invoiceNumber: "API-1", totalSen: 50_000, askedSen: 97_000 },
    lines: [{ amountSen: 47_000, department: "supply", projectId: 7, unitId: "U1" }] });
});
test("both bills of a split request, else its one, else none", () => {
  expect(billsOf({ ...request, splitInvoices: [bill("API-1"), bill("API-2")] }).map((b) => b.id)).toEqual(["API-1", "API-2"]);
  expect(billsOf({ ...request, splitInvoices: [] }).map((b) => b.id)).toEqual(["API-1"]);
  expect(billsOf({ ...request, splitInvoices: [], apInvoice: null })).toEqual([]);
});
