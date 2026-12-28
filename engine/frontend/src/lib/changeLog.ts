import { api } from "../api/client";
import { useQuery } from "../hooks/useQuery";
import { fmtDateTime } from "../vendor/shared/format";

export type ChangeLogDocType = "SO" | "PO" | "DO" | "GRN";
export type ChangeLogAuthor = "person" | "machine";
export type ChangeLogAuthorFilter = ChangeLogAuthor | "all";

export interface ChangeLogFieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface ChangeLogChange {
  id: string;
  at: string;
  author: ChangeLogAuthor;
  who: string | null;
  action: string;
  source: string | null;
  status: string | null;
  fields: ChangeLogFieldChange[];
}

export interface ChangeLogDocument {
  docType: ChangeLogDocType;
  docNo: string;
  entityId: string | null;
  lastChangeAt: string;
  changeCount: number;
  people: string[];
  changes: ChangeLogChange[];
}

export interface ChangeLogResponse {
  window: { since: string; until: string; hours: number };
  filters: { author: ChangeLogAuthorFilter; docTypes: ChangeLogDocType[] };
  totals: {
    changesByPerson: number;
    changesBySystem: number;
    documents: number;
    documentsShown: number;
    people: number;
    truncated: boolean;
  };
  documents: ChangeLogDocument[];
}

export interface ChangeLogFilters {
  hours: number;
  author: ChangeLogAuthorFilter;
  docType: ChangeLogDocType | "all";
}

export const CL_WINDOWS: Array<{ hours: number; label: string }> = [
  { hours: 24, label: "Today" },
  { hours: 24 * 3, label: "3 days" },
  { hours: 24 * 7, label: "7 days" },
  { hours: 24 * 30, label: "30 days" },
];

export const CL_DEFAULT_FILTERS: ChangeLogFilters = {
  hours: 24 * 7,
  author: "person",
  docType: "all",
};

export const CL_DOC_TYPES: ChangeLogDocType[] = ["SO", "PO", "DO", "GRN"];

export const CL_DOC_TYPE_LABEL: Record<ChangeLogDocType, string> = {
  SO: "Sales order",
  PO: "Purchase order",
  DO: "Delivery order",
  GRN: "Goods receipt",
};

const CL_ACTION_LABEL: Record<string, string> = {
  CREATE: "Created",
  UPDATE: "Changed",
  UPDATE_DETAILS: "Changed details",
  UPDATE_STATUS: "Changed status",
  UPDATE_LINE: "Changed a line",
  ADD_LINE: "Added a line",
  DELETE_LINE: "Removed a line",
  ADD_PAYMENT: "Added a payment",
  UPDATE_PAYMENT: "Changed a payment",
  DELETE_PAYMENT: "Removed a payment",
  POST: "Posted",
  CANCEL: "Cancelled",
  REVERSE: "Reversed",
  DELETE: "Deleted",
  SEND: "Sent to the supplier",
  STATUS: "Changed status",
  AMENDMENT_PO_APPROVED: "Approved a purchase-order amendment",
  SUBMIT_FOR_APPROVAL: "Sent for approval",
  WITHDRAW_FROM_APPROVAL: "Withdrew from approval",
  APPROVE: "Approved",
  REJECT: "Rejected",
  CHECK: "Checked",
  RECOUNT_FAILED: "A recount failed",
  BIND_SHADOW: "Shadow allocation note",
};

export function clActionLabel(action: string): string {
  return CL_ACTION_LABEL[action] ?? action;
}

export function clWhoLabel(change: ChangeLogChange): string {
  if (change.author === "machine") return change.who ?? "System";
  return change.who ?? "Unknown user";
}

export function clValueLabel(v: unknown): string {
  if (v === null || v === undefined) return "(empty)";
  if (typeof v === "string") return v.trim() === "" ? "(empty)" : v;
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

const CL_FIELD_LABEL: Record<string, string> = {
  status: "Status",
  qty: "Quantity",
  unitPrice: "Unit price",
  unit_price_sen: "Unit price",
  totalSen: "Total",
  total_sen: "Total",
  paidSen: "Paid",
  balanceSen: "Balance",
  depositSen: "Deposit",
  itemCode: "Item code",
  item_code: "Item code",
  description: "Description",
  description2: "Build text",
  deliveryAddress: "Delivery address",
  delivery_address: "Delivery address",
  customerDeliveryDate: "Delivery date",
  processingDate: "Processing date",
  salesperson_id: "Salesperson",
  remark2: "Remark 2",
  remark3: "Remark 3",
  remark4: "Remark 4",
  note: "Note",
  stockStatus: "Stock status",
  variants: "Variants",
};

export function clFieldLabel(field: string): string {
  return CL_FIELD_LABEL[field] ?? field;
}

export function clWhen(iso: string): string {
  return fmtDateTime(iso);
}

export function clVerdict(r: ChangeLogResponse | null): string {
  if (!r) return "";
  const t = r.totals;
  const days = Math.round(r.window.hours / 24);
  const span = days >= 1 ? `${days} day${days === 1 ? "" : "s"}` : `${r.window.hours} hours`;
  if (t.changesByPerson === 0) {
    return `Nobody changed anything in the last ${span}. The system itself made ${t.changesBySystem} automatic change(s) — those are not staff edits.`;
  }
  return `${t.changesByPerson} change(s) by ${t.people} person/people across ${t.documents} document(s) in the last ${span}.`
    + ` The system itself made another ${t.changesBySystem}, counted separately.`;
}

export function clTruncationNote(r: ChangeLogResponse | null): string | null {
  if (!r?.totals.truncated) return null;
  return "This window holds more changes than one read returns, so every count above is a floor, not a total. Narrow the window or the document type to see all of it.";
}

export function buildChangeLogQs(f: ChangeLogFilters): string {
  const p = new URLSearchParams();
  p.set("hours", String(f.hours));
  p.set("author", f.author);
  if (f.docType !== "all") p.set("docType", f.docType);
  return `?${p.toString()}`;
}

/**
 * The change log for the ACTIVE COMPANY. The company is never a parameter — the
 * client stamps X-Company-Id and the route's own predicate is the boundary,
 * exactly as on the AutoCount Sync page.
 */
export function useChangeLog(filters: ChangeLogFilters, enabled = true) {
  const qs = buildChangeLogQs(filters);
  return useQuery<ChangeLogResponse>(
    "/api/scm/change-log",
    () => api.get<ChangeLogResponse>(`/api/scm/change-log${qs}`),
    [qs],
    { staleTime: 30_000, keepPreviousData: true, enabled },
  );
}
