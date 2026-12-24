import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";

export type LineDepartment = "rental" | "supply" | "shared";
export type FormalInvoice = { state: "OWED" | "RECEIVED" | "CHECKED"; note: string | null; at: string | null; by: string | null; auto: boolean };
export type ClaimFile = { id: string; fileName: string; mime: string; officialDoc?: boolean };
export type ReceiptStatus = "RENO_REVIEW" | "HANDED_IN" | "CHECKED" | "TOPPED_UP" | "PAID_BACK" | "REJECTED" | "REPAID" | "WRITTEN_OFF" | "REPLACED";
export type ClaimLine = {
  id?: string;
  department: LineDepartment; unitId: string | null; maintenanceIssueId: string | null; projectId: number | null;
  accountCode: string | null; amountSen: number; description: string | null;
  subDepartmentId?: string | null;
  targetLabel?: string | null;
};
export type Receipt = {
  id: string; receiptNo: string; submitterUserId: string; submitterName: string; floatId: string | null; spendDate: string;
  amountSen: number; vendorName: string | null; note: string | null; status: ReceiptStatus; rejectReason: string | null;
  checkedAt: string | null; checkedBy: string | null; renoReviewedBy?: string | null; renoReviewedAt?: string | null; topUpPvId: string | null; paybackPvId: string | null; replacesId: string | null;
  source: string; lines: ClaimLine[]; files: ClaimFile[]; overLimit?: boolean;
  formalInvoice?: FormalInvoice | null;
  floatName?: string | null;
  /** Finance's pay-back list only: where the money goes. The bank given on the claim (Direct Claim to Me) when there is
   *  one, else the saved details; differsFromSaved when the claim's account is not the saved one or nothing is saved. */
  bank?: { bankName: string; accountNo: string; accountName: string | null; fromClaim: boolean; differsFromSaved: boolean } | null;
  /** Finance's pay-back list only: who the money goes to, when a claim is handed in for someone else (chew, 16 Dec 2026);
   *  else the person who handed it in. */
  payTo?: string;
  bankSavedFor?: string | null;
  keepsFloat?: { department: string | null; lastTopUp: { pvNumber: string; amountSen: number; date: string | null; status: string } | null } | null;
  recoveries?: { unitId: string; amountSen: number; charged: boolean }[];
  supplierId?: string | null; purchaseOrderId?: string | null; poNumber?: string | null;
};
export type RequestStatus = "RENO_REVIEW" | "SUBMITTED" | "PART_PAID" | "PAID" | "REJECTED" | "CLOSED" | "WITHDRAWN";
export type PaymentRequest = {
  id: string; requestNo: string; type: "PAYMENT" | "DEPOSIT"; requesterUserId: string; requesterName: string; supplierId: string | null;
  payeeName: string; payeeToCheck: boolean; purchaseOrderId: string | null; wantedOn: string | null; owesFormalInvoice: boolean;
  poNumber?: string | null;
  note: string | null; amountSen: number; status: RequestStatus; reason: string | null; decidedBy: string | null; createdAt: string;
  renoReviewedBy?: string | null; renoReviewedAt?: string | null;
  lines: ClaimLine[]; files: ClaimFile[]; vouchers: { id: string; pvNumber: string; status: string }[];
  formalInvoice?: FormalInvoice | null;
  recoveries?: { unitId: string; amountSen: number; charged: boolean }[];
  /** Made from utility bills (Utility bills): paid by voucher against the accrual, never through an AP invoice. */
  fromBills?: boolean;
  apInvoice?: { id: string; invoiceNumber: string; status: string; provisional: boolean; totalSen: number; paidSen: number;
    draftVouchers?: { id: string; pvNumber: string }[] } | null;
  /** A petty cash top-up still open: its float, and what it needs now (the amount asked may be older). */
  topUp?: { floatId: string; departmentName: string; accountCode: string | null; floatSen: number; balanceSen: number; toPaySen: number } | null;
  parentRequestNo?: string | null;
  balanceRequests?: { id: string; requestNo: string; status: string }[];
  askedLines?: unknown[] | null; askedAmountSen?: number | null;
};
export function requestStatusNote(r: { status: string; reason: string | null; decidedBy: string | null }): string | null {
  if (!r.reason) return null;
  if (r.status === "REJECTED" || r.status === "CLOSED") return r.reason;
  return `Rejected before${r.decidedBy ? ` by ${r.decidedBy}` : ""}: ${r.reason}`;
}

export type FloatSummary = {
  id: string; floatSen: number; balanceSen: number; low: boolean; lastTopUpOn: string | null; topUpRequested?: boolean; topUpRequestNo?: string | null;
  departmentName?: string; keeperName?: string; warnPct?: number; active?: boolean;
  accountCode: string | null; accountName: string | null;
  openingSen?: number; openingOn?: string | null;
  canIssuePo?: boolean;
};
export type FloatRow = FloatSummary & {
  departmentId: string; departmentName: string; keeperUserId: string; keeperName: string; warnPct: number; active: boolean;
  topUpRequested: boolean; waitingCheckSen: number; waitingCheckCount: number;
};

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
export const useFormalInvoices = () => useQuery({
  queryKey: ["formal-invoices"], queryFn: () => authedFetch<{ requests: PaymentRequest[]; receipts: Receipt[] }>("/accounting/formal-invoices"),
});

export const useFinanceAction = () => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = "POST", body = {} }: { path: string; method?: "POST" | "PATCH" | "PUT"; body?: unknown }) =>
      authedFetch<Record<string, unknown>>(path, { method, body: JSON.stringify(body) }),
    onSuccess: () => {
      for (const key of ["petty-floats", "petty-float", "petty-finance", "petty-overrides", "payment-requests", "formal-invoices"]) void qc.invalidateQueries({ queryKey: [key] });
    },
  });
};
export const pettyPath = PETTY;
export const requestsPath = REQUESTS;
