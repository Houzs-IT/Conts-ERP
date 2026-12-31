// Conts only (not part of Houzs's code): finance's petty cash and payment requests (SOP 3.2, 6; design
// docs/superpowers/specs/2026-10-28-payment-requests-petty-cash-design.md), from /api/scm/accounting
// (petty-cash-routes.ts, payment-request-routes.ts). Staff hand in receipts in Property OS.
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";

export type LineDepartment = "rental" | "supply" | "shared";
/** A formal invoice owed on a request, a claim or a petty cash receipt (chew, 18 Dec 2026; engine conts/formal-invoice.ts):
 *  OWED finance marked it, with what is wanted (`note`), or `auto` on a quotation paid in full; RECEIVED the person sent
 *  it from My claims; CHECKED finance accepted it. `at` and `by` are the last change. */
export type FormalInvoice = { state: "OWED" | "RECEIVED" | "CHECKED"; note: string | null; at: string | null; by: string | null; auto: boolean };
/** The Formal invoices list only: what the invoice sent for a quotation says; `problem` when a person has to look (engine
 *  conts/formal-invoice-check.ts). */
export type FormalRead = { number: string | null; date: string | null; totalSen: number | null; problem: string | null };
/** A file handed in, or sent later as the formal invoice (`officialDoc`). */
export type ClaimFile = { id: string; fileName: string; mime: string; officialDoc?: boolean };
export type ReceiptStatus = "RENO_REVIEW" | "HANDED_IN" | "CHECKED" | "TOPPED_UP" | "PAID_BACK" | "REJECTED" | "REPAID" | "WRITTEN_OFF" | "REPLACED";
export type ClaimLine = {
  /** A request line's id: the account finance chooses for it on Make voucher / Make AP invoice is keyed by it. */
  id?: string;
  department: LineDepartment; unitId: string | null; maintenanceIssueId: string | null; projectId: number | null;
  accountCode: string | null; amountSen: number; description: string | null;
  /** Its sub-department (SOP 1.1; chew 4 Nov 2026): set on hand-in, changed by finance while checking. */
  subDepartmentId?: string | null;
  /** The unit ("Agile C-13-13A"), job or project the line is for, when the list names it. */
  targetLabel?: string | null;
};
/** A petty cash claim's split saved half done (0573; finance, 29 Dec 2026): a line keeps which of the claim's lines it is from. */
export type SplitDraftLine = {
  fromId: string | null; page: number | null; description: string; accountCode: string; amountSen: number;
  department: LineDepartment; subDepartmentId: string | null; unitId: string | null; projectId: number | null;
};
export type SplitDraft = { lines: SplitDraftLine[]; changeTotal: boolean; savedBy: string | null; savedAt: string };
export type Receipt = {
  id: string; receiptNo: string; submitterUserId: string; submitterName: string; floatId: string | null; spendDate: string;
  amountSen: number; vendorName: string | null; note: string | null; status: ReceiptStatus; rejectReason: string | null;
  checkedAt: string | null; checkedBy: string | null; renoReviewedBy?: string | null; renoReviewedAt?: string | null; topUpPvId: string | null; paybackPvId: string | null; replacesId: string | null;
  source: string; lines: ClaimLine[]; files: ClaimFile[]; overLimit?: boolean;
  formalInvoice?: FormalInvoice | null;
  /** The Formal invoices list only: the department of the petty cash float it was handed in on. */
  floatName?: string | null;
  /** Finance's pay-back list only: where the money goes. The bank given on the claim (Direct Claim to Me) when there is
   *  one, else the saved details; differsFromSaved when the claim's account is not the saved one or nothing is saved. */
  bank?: { bankName: string; accountNo: string; accountName: string | null; fromClaim: boolean; differsFromSaved: boolean } | null;
  /** Finance's pay-back list only: who the money goes to, when a claim is handed in for someone else (chew, 16 Dec 2026);
   *  else the person who handed it in. */
  payTo?: string;
  /** Whose saved account that is, when it is someone else's on the staff list; null when it is nobody's saved one. */
  bankSavedFor?: string | null;
  /** Finance's pay-back list only, on a claim still to be paid: the person keeps a petty cash float, and its last top-up
   *  (finance, 7 Dec 2026: CLM-2611-008 claimed what the float's top-up had already paid). */
  keepsFloat?: { department: string | null; lastTopUp: { pvNumber: string; amountSen: number; date: string | null; status: string } | null } | null;
  /** What each unit's owner pays back (0363): charged to the owner as O2 once finance checks the claim (`charged`). */
  recoveries?: { unitId: string; amountSen: number; charged: boolean }[];
  /** The split finance saved half done, while the claim waits for its check. */
  splitDraft?: SplitDraft | null;
  /** The supplier and the PO a Claim to Me names, as a request does (0424; chew, 2 Dec 2026), and the PO's number. */
  supplierId?: string | null; purchaseOrderId?: string | null; poNumber?: string | null;
  /** The production orders its lines paid for, by number (0585). */
  productionNumber?: string | null;
};
export type RequestStatus = "RENO_REVIEW" | "SUBMITTED" | "PART_PAID" | "PAID" | "REJECTED" | "CLOSED" | "WITHDRAWN";
/** A supplier's revised quotation or invoice on a request already booked (engine conts/request-revisions.ts). */
export type RequestRevision = {
  id: string; requestId: string; no: number; kind: "QUOTATION" | "INVOICE"; status: "REVIEW" | "FINANCE" | "RETURNED" | "WITHDRAWN" | "ACCEPTED"; oldTotalSen: number; newTotalSen: number;
  note: string; sentAt: string; sentBy: string | null; reviewedBy: string | null; reviewedAt: string | null; decidedBy: string | null; decidedAt: string | null; reason: string | null;
};
/** An AP invoice a request is paid through. */
export type RequestBill = { id: string; invoiceNumber: string; status: string; provisional: boolean; totalSen: number; paidSen: number;
  /** The unposted vouchers paying the bill (an AP Payment names no request; finance, 10 Dec 2026). */
  draftVouchers?: { id: string; pvNumber: string }[] };
export type PaymentRequest = {
  id: string; requestNo: string; type: "PAYMENT" | "DEPOSIT"; requesterUserId: string; requesterName: string; supplierId: string | null;
  payeeName: string; payeeToCheck: boolean; purchaseOrderId: string | null; wantedOn: string | null; owesFormalInvoice: boolean;
  /** The number of the PO it pays (chew, 2 Dec 2026: finance sees which PO each request is for). */
  poNumber?: string | null;
  note: string | null; amountSen: number; status: RequestStatus; reason: string | null; decidedBy: string | null; createdAt: string;
  renoReviewedBy?: string | null; renoReviewedAt?: string | null;
  lines: ClaimLine[]; files: ClaimFile[]; vouchers: { id: string; pvNumber: string; status: string }[];
  formalInvoice?: FormalInvoice | null;
  formalRead?: FormalRead | null;
  /** What each unit's owner pays back (0352): charged to the owner as O2 once the request is paid (`charged`). */
  recoveries?: { unitId: string; amountSen: number; charged: boolean }[];
  /** Conts (chew, 15 Nov 2026): the AP invoice it is paid through (then paid on the Payment voucher page, against the
   *  bill); a balance's deposit, a deposit's balance requests; what was first asked, once the bill changed it. */
  /** Made from utility bills (Utility bills): paid by voucher against the accrual, never through an AP invoice. */
  fromBills?: boolean;
  apInvoice?: RequestBill | null;
  /** The request booked as two AP invoices (finance, 24 Dec 2026), in order; one alone once the other is cancelled. */
  splitInvoices?: RequestBill[];
  /** A petty cash top-up still open: its float, and what it needs now (the amount asked may be older). */
  topUp?: { floatId: string; departmentName: string; accountCode: string | null; floatSen: number; balanceSen: number; toPaySen: number } | null;
  parentRequestNo?: string | null;
  balanceRequests?: { id: string; requestNo: string; status: string }[];
  askedLines?: unknown[] | null; askedAmountSen?: number | null;
  revisions?: RequestRevision[];
};
/** The line under a request's status: why it was rejected or closed; for one sent again after a rejection (it keeps its
 *  number, chew 13 Nov 2026), that it was rejected before, by whom and why, so finance checks what changed. */
export function requestStatusNote(r: { status: string; reason: string | null; decidedBy: string | null }): string | null {
  if (!r.reason) return null;
  if (r.status === "REJECTED" || r.status === "CLOSED") return r.reason;
  return `Rejected before${r.decidedBy ? ` by ${r.decidedBy}` : ""}: ${r.reason}`;
}

export type FloatSummary = {
  id: string; floatSen: number; balanceSen: number; low: boolean; lastTopUpOn: string | null; topUpRequested?: boolean; topUpRequestNo?: string | null;
  departmentName?: string; keeperName?: string; warnPct?: number; active?: boolean;
  /** The float's own account in the chart, e.g. 315-0101 PETTY CASH - AMIN; null books nothing. */
  accountCode: string | null; accountName: string | null;
  /** Cash the keeper held when the float started on the ERP (counted at go-live), and the day it was counted. */
  openingSen?: number; openingOn?: string | null;
  /** Finance may issue a purchase order from this float's receipts (finance, 11 Dec 2026). */
  canIssuePo?: boolean;
};
export type FloatRow = FloatSummary & {
  departmentId: string; departmentName: string; keeperUserId: string; keeperName: string; warnPct: number; active: boolean;
  topUpRequested: boolean; waitingCheckSen: number; waitingCheckCount: number;
};

/* Plain words for statuses, the same everywhere. */
export const RECEIPT_STATUS: Record<ReceiptStatus, string> = {
  RENO_REVIEW: "With renovation review", HANDED_IN: "Waiting for a check", CHECKED: "Checked", TOPPED_UP: "Topped up", PAID_BACK: "Paid back",
  REJECTED: "Rejected", REPAID: "Repaid", WRITTEN_OFF: "Written off", REPLACED: "Replaced",
};
export const REQUEST_STATUS: Record<RequestStatus, string> = {
  RENO_REVIEW: "With renovation review", SUBMITTED: "Waiting for payment", PART_PAID: "Part paid", PAID: "Paid", REJECTED: "Rejected", CLOSED: "Closed", WITHDRAWN: "Withdrawn",
};
export const DEPARTMENT: Record<LineDepartment, string> = { rental: "Rental", supply: "Renovation", shared: "Shared" };

const PETTY = "/accounting/petty-cash";
const REQUESTS = "/accounting/payment-requests";

export const financeReceiptFileUrl = (receiptId: string, fileId: string, mime: string) => api.fetchBlobUrl(`/api/scm${PETTY}/receipts/${receiptId}/files/${fileId}`, mime);
export const requestFileUrl = (requestId: string, fileId: string, mime: string) => api.fetchBlobUrl(`/api/scm${REQUESTS}/${requestId}/files/${fileId}`, mime);

/** What the lists on screen have already read, the newest reading first. */
const listed = <T,>(qc: QueryClient, key: string): T[] =>
  qc.getQueryCache().findAll({ queryKey: [key] }).sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
    .map((q) => q.state.data as T | undefined).filter((d): d is T => !!d);

/* ── Finance ───────────────────────────────────────────────────────── */
export const useFloats = () => useQuery({
  queryKey: ["petty-floats"],
  queryFn: () => authedFetch<{ floats: FloatRow[]; totals: { floatSen: number; balanceSen: number; waitingCheckSen: number } }>(`${PETTY}/floats`),
});
export const useFloatReceipts = (floatId: string, month: string) => useQuery({
  queryKey: ["petty-float", floatId, month],
  queryFn: () => authedFetch<{ float: FloatSummary; receipts: Receipt[] }>(`${PETTY}/floats/${floatId}/receipts${month ? `?month=${month}` : ""}`),
});
export const useFinanceReceipts = (month: string) => useQuery({
  queryKey: ["petty-finance", month], queryFn: () => authedFetch<{ receipts: Receipt[] }>(`${PETTY}/receipts${month ? `?month=${month}` : ""}`),
});
export const useOverrides = () => useQuery({ queryKey: ["petty-overrides"], queryFn: () => authedFetch<{ overrides: { userId: string; floatId: string }[] }>(`${PETTY}/overrides`) });
export const usePaymentRequests = (status: string) => useQuery({
  queryKey: ["payment-requests", status], queryFn: () => authedFetch<{ requests: PaymentRequest[] }>(`${REQUESTS}${status ? `?status=${status}` : ""}`),
});
/** One request on its own page; shown at once from a list already read, while it is read again. */
export const usePaymentRequest = (id: string, enabled: boolean) => {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["payment-requests", "one", id], enabled,
    queryFn: () => authedFetch<{ requests: PaymentRequest[] }>(`${REQUESTS}?id=${encodeURIComponent(id)}`),
    placeholderData: () => { const x = listed<{ requests: PaymentRequest[] }>(qc, "payment-requests").flatMap((d) => d.requests).find((r) => r.id === id); return x && { requests: [x] }; },
  });
};
/** One claim finance pays back, the same way. */
export const useFinanceReceipt = (id: string, enabled: boolean) => {
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["petty-finance", "one", id], enabled,
    queryFn: () => authedFetch<{ receipts: Receipt[] }>(`${PETTY}/receipts?id=${encodeURIComponent(id)}`),
    placeholderData: () => { const x = listed<{ receipts: Receipt[] }>(qc, "petty-finance").flatMap((d) => d.receipts).find((r) => r.id === id); return x && { receipts: [x] }; },
  });
};
/** Every request, claim and petty cash receipt whose formal invoice is owed, or sent and waiting for finance. */
export const useFormalInvoices = (enabled = true) => useQuery({
  queryKey: ["formal-invoices"], enabled, queryFn: () => authedFetch<{ requests: PaymentRequest[]; receipts: Receipt[] }>("/accounting/formal-invoices"),
});

/** One mutation for every finance action: the path and body, then everything petty cash and requests refreshes. */
export const useFinanceAction = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "POST", body = {} }: { path: string; method?: "POST" | "PATCH" | "PUT"; body?: unknown }) =>
      authedFetch<Record<string, unknown>>(path, { method, body: JSON.stringify(body) }),
    onSuccess: () => {
      for (const key of ["petty-floats", "petty-float", "petty-finance", "petty-overrides", "payment-requests", "request-revisions", "formal-invoices", "ap-invoices", "ap-invoice", "ap-invoice-files"]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
};
export const pettyPath = PETTY;
export const requestsPath = REQUESTS;
