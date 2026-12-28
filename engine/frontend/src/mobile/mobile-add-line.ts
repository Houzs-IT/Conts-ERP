import {
  canOperateGoodsReceipts,
  canOperatePurchaseInvoices,
  canOperatePurchaseOrders,
  canOperateSalesInvoices,
} from "../auth/salesAccess";
import {
  goodsReceiptLinesLocked,
  purchaseInvoiceLinesLocked,
  purchaseOrderLinesLocked,
  salesInvoiceLinesOpen,
} from "../vendor/scm/lib/line-add-lock";
import type { AccessLevel, AuthUser } from "../types";

export type AddLineDoc = "po" | "grn" | "pi" | "si";

export const MODULE_TO_ADD_LINE_DOC: Readonly<Partial<Record<string, AddLineDoc>>> = {
  "mfg-purchase-orders": "po",
  grns: "grn",
  "purchase-invoices": "pi",
  "sales-invoices": "si",
};

export type AddLineAccess = {
  user: AuthUser | null;
  can: (perm: string) => boolean;
  pageAccess: (page: string) => AccessLevel;
};

export type AddLineHeader = Record<string, unknown> | null;

const str = (v: unknown): string | null => (typeof v === "string" ? v : null);
const bool = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

/**
 * Is "Add line" offered on this document, to this person? No default arm: a
 * fifth document that forgets its gate does not compile.
 *
 * A header with no status has not loaded, and answers FALSE before any rule is
 * asked. Not left to the lock rules: the PO / GRN / SI rules happen to read a
 * missing status as closed, but the purchase invoice's (CANCELLED or paid) reads
 * it as OPEN — the desktop editors never meet that case because they only ask
 * once the document exists (`pi ? … : true`). Caught by the test, not by reading.
 */
export function mayAddLine(doc: AddLineDoc, header: AddLineHeader, access: AddLineAccess): boolean {
  const h = header ?? {};
  const status = str(h.status);
  if (!status) return false;
  switch (doc) {
    case "po":
      return canOperatePurchaseOrders(access.can, access.pageAccess)
        && !purchaseOrderLinesLocked({ status, has_children: bool(h.has_children) });
    case "grn":
      return canOperateGoodsReceipts(access.can, access.pageAccess)
        && !goodsReceiptLinesLocked({ status, has_children: bool(h.has_children) });
    case "pi":
      return canOperatePurchaseInvoices(access.can, access.pageAccess)
        && !purchaseInvoiceLinesLocked({ status, paid_sen: num(h.paid_sen) });
    case "si":
      return canOperateSalesInvoices(access.user, access.can, access.pageAccess)
        && salesInvoiceLinesOpen({ status });
    default: {
      const unreachable: never = doc;
      return unreachable;
    }
  }
}

export type AddLineDraft = {
  itemCode: string;
  name: string;
  itemGroup: string;
  qty: number;
  /** Typed by the operator; null until they do. Never the catalog SELLING
   *  price the SKU picker carries (on a purchase line that would be booked as
   *  cost), and never a "0.00" box that silently drops keystrokes landing
   *  before its select-on-focus (docs/bugs, the phone direct-create entry). */
  unitPriceSen: number | null;
};

export function addLineBlockers(draft: AddLineDraft): string[] {
  const out: string[] = [];
  if (!draft.itemCode.trim()) out.push("Pick an item.");
  if (!(draft.qty > 0)) out.push("Quantity must be more than zero.");
  return out;
}

export function addLinePayload(
  doc: AddLineDoc,
  docId: string,
  draft: AddLineDraft,
  receivedOn: string | null,
): Record<string, unknown> {
  const itemCode = draft.itemCode.trim();
  const materialName = draft.name.trim() || itemCode;
  const unitPriceSen = draft.unitPriceSen ?? 0;
  const itemGroup = draft.itemGroup || undefined;
  switch (doc) {
    case "po":
      return { poId: docId, materialKind: "mfg_product", itemCode, materialName, qty: draft.qty, unitPriceSen, itemGroup, soItemId: null };
    case "grn":
      return { grnId: docId, purchaseOrderItemId: null, materialKind: "mfg_product", itemCode, materialName, itemGroup, qty: draft.qty, unitPriceSen, deliveryDate: receivedOn ?? undefined };
    case "pi":
      return { id: docId, materialKind: "mfg_product", itemCode, materialName, qty: draft.qty, unitPriceSen, discountSen: 0, itemGroup };
    case "si":
      return { id: docId, itemCode, description: draft.name.trim() || null, qty: draft.qty, unitPriceSen, discountSen: 0, uom: "UNIT" };
    default: {
      const unreachable: never = doc;
      return unreachable;
    }
  }
}
