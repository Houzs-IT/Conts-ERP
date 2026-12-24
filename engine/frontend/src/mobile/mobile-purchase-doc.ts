import { missingVariantAxes } from "../vendor/shared/so-variant-rule";
import {
  canOperateGoodsReceipts,
  canOperatePurchaseInvoices,
  canOperatePurchaseOrders,
} from "../auth/salesAccess";
import type { AccessLevel } from "../types";

export type PurchaseDocKind = "po" | "grn" | "pi";

export const MODULE_TO_PURCHASE_DOC: Readonly<Record<string, PurchaseDocKind>> = {
  "mfg-purchase-orders": "po",
  grns: "grn",
  "purchase-invoices": "pi",
};

/**
 * May this user open the direct create for `kind`? One arm per document, each
 * the SAME helper the rest of the app uses for that document, and NO default
 * arm: a fourth kind that forgets its gate does not compile (MobileApp's convert
 * gate was bought with exactly that — a `: true` fall-through handed the "+" to
 * view-only holders of two documents).
 */
export function mayCreatePurchaseDoc(
  kind: PurchaseDocKind,
  can: (perm: string) => boolean,
  pageAccess: (page: string) => AccessLevel,
): boolean {
  switch (kind) {
    case "po":
      return canOperatePurchaseOrders(can, pageAccess);
    case "grn":
      return canOperateGoodsReceipts(can, pageAccess);
    case "pi":
      return canOperatePurchaseInvoices(can, pageAccess);
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

export function convertInsteadFor(kind: PurchaseDocKind): { target: "po" | "grn"; label: string } | null {
  switch (kind) {
    case "po":
      return { target: "po", label: "From a Sales Order instead" };
    case "grn":
      return { target: "grn", label: "From a Purchase Order instead" };
    case "pi":
      return null;
    default: {
      const unreachable: never = kind;
      return unreachable;
    }
  }
}

export type PurchaseLineDraft = {
  key: string;
  itemCode: string;
  name: string;
  itemGroup: string;
  qty: number;
  /** TYPED by the operator; null until they do. Never seeded from the SKU
   *  picker: the picker's `unitPriceSen` is the catalog SELLING price, and on a
   *  purchase document that number would be booked as COST.
   *
   *  Blank rather than 0 on purpose. The shared MoneyInput refuses a keystroke
   *  that would give 3 decimals, and a "0.00" box only accepts typing once its
   *  select-on-focus (a setTimeout) has selected the text — typing that lands
   *  first is dropped keystroke by keystroke and the line saves at RM 0 with no
   *  message. Reproduced in a real 375px render 2026-09-13: "12.50" appended to
   *  "0.00" left "0.00". An empty box has nothing for a keystroke to collide
   *  with, on any browser. Sent as 0 when still blank, exactly as a desktop
   *  line with no price is. */
  unitPriceSen: number | null;
  remark: string;
  projectId: number | null;
};

export type PurchaseHeaderDraft = {
  supplierId: string;
  docDate: string;
  secondDate: string;
  warehouseId: string;
  reference: string;
  projectId: number | null;
  notes: string;
};

export type PurchaseDocConfig = {
  title: string;
  label: string;
  docDateLabel: string;
  secondDateLabel: string | null;
  warehouseLabel: string | null;
  referenceLabel: string | null;
  confirmLabel: string;
};

export const PURCHASE_DOC_CONFIG: Record<PurchaseDocKind, PurchaseDocConfig> = {
  po: {
    title: "New Purchase Order",
    label: "Purchase order",
    docDateLabel: "PO date",
    secondDateLabel: "Expected delivery",
    warehouseLabel: "Purchase location",
    referenceLabel: null,
    confirmLabel: "Confirm PO",
  },
  grn: {
    title: "New Goods Receipt",
    label: "Goods receipt",
    docDateLabel: "Received on",
    secondDateLabel: null,
    warehouseLabel: "Receive into",
    referenceLabel: "Supplier delivery note",
    confirmLabel: "Receive & post",
  },
  pi: {
    title: "New Purchase Invoice",
    label: "Purchase invoice",
    docDateLabel: "Invoice date",
    secondDateLabel: "Due date",
    warehouseLabel: null,
    referenceLabel: "Supplier invoice no.",
    confirmLabel: "Confirm & post",
  },
};

export function realLines(lines: PurchaseLineDraft[]): PurchaseLineDraft[] {
  return lines.filter((l) => l.itemCode.trim() !== "" && l.qty > 0);
}

export function createBlockers(
  kind: PurchaseDocKind,
  header: PurchaseHeaderDraft,
  lines: PurchaseLineDraft[],
): string[] {
  const cfg = PURCHASE_DOC_CONFIG[kind];
  const out: string[] = [];
  if (!header.supplierId) out.push("Pick the supplier.");
  if (cfg.warehouseLabel && !header.warehouseId) out.push(`Pick the ${cfg.warehouseLabel.toLowerCase()}.`);
  if (realLines(lines).length === 0) out.push("Add at least one item with a quantity.");
  return out;
}

export type VariantGap = { itemCode: string; missing: string[] };

export function poConfirmVariantGaps(lines: PurchaseLineDraft[]): VariantGap[] {
  return realLines(lines)
    .map((l) => ({
      itemCode: l.itemCode,
      missing: missingVariantAxes(l.itemGroup, {}, l.itemCode).map((a) => a.label),
    }))
    .filter((g) => g.missing.length > 0);
}

export function variantGapMessage(gaps: VariantGap[]): { title: string; body: string } {
  return {
    title: "Complete the product options before confirming this PO:",
    body:
      gaps.map((g) => `• ${g.itemCode}: ${g.missing.join(", ")}`).join("\n") +
      "\n\nThe supplier needs these to know what to make. (Special Orders stay optional.)" +
      "\n\nSave it as a draft now; the options are set on the purchase order on desktop.",
  };
}

const trimmedOrUndefined = (s: string): string | undefined => (s.trim() ? s.trim() : undefined);

export function buildPoPayload(header: PurchaseHeaderDraft, lines: PurchaseLineDraft[], asDraft: boolean) {
  return {
    supplierId: header.supplierId,
    currency: "MYR" as const,
    poDate: header.docDate,
    expectedAt: trimmedOrUndefined(header.secondDate),
    purchaseLocationId: header.warehouseId,
    projectId: header.projectId ?? undefined,
    notes: trimmedOrUndefined(header.notes),
    asDraft,
    items: realLines(lines).map((l) => ({
      materialKind: "mfg_product" as const,
      itemCode: l.itemCode,
      materialName: l.name || l.itemCode,
      qty: l.qty,
      unitPriceSen: l.unitPriceSen ?? 0,
      notes: trimmedOrUndefined(l.remark),
      itemGroup: l.itemGroup || undefined,
      soItemId: null,
      projectId: l.projectId ?? undefined,
    })),
  };
}

export function buildGrnPayload(header: PurchaseHeaderDraft, lines: PurchaseLineDraft[], asDraft: boolean) {
  return {
    purchaseOrderId: null,
    supplierId: header.supplierId,
    asDraft,
    warehouseId: header.warehouseId,
    receivedAt: header.docDate,
    deliveryNoteRef: trimmedOrUndefined(header.reference),
    notes: trimmedOrUndefined(header.notes),
    currency: "MYR",
    exchangeRate: 1,
    items: realLines(lines).map((l) => ({
      purchaseOrderItemId: null,
      materialKind: "mfg_product",
      itemCode: l.itemCode,
      materialName: l.name || l.itemCode,
      qtyReceived: l.qty,
      qtyAccepted: l.qty,
      qtyRejected: 0,
      unitPriceSen: l.unitPriceSen ?? 0,
      notes: trimmedOrUndefined(l.remark),
      itemGroup: l.itemGroup || undefined,
    })),
  };
}

export function buildPiPayload(header: PurchaseHeaderDraft, lines: PurchaseLineDraft[], asDraft: boolean) {
  return {
    supplierId: header.supplierId,
    purchaseOrderId: null,
    grnId: null,
    supplierInvoiceRef: trimmedOrUndefined(header.reference),
    invoiceDate: header.docDate,
    dueDate: trimmedOrUndefined(header.secondDate),
    notes: trimmedOrUndefined(header.notes),
    asDraft,
    currency: "MYR",
    exchangeRate: 1,
    items: realLines(lines).map((l) => ({
      grnItemId: null,
      materialKind: "mfg_product",
      itemCode: l.itemCode,
      materialName: l.name || l.itemCode,
      qty: l.qty,
      unitPriceSen: l.unitPriceSen ?? 0,
      notes: trimmedOrUndefined(l.remark),
      itemGroup: l.itemGroup || undefined,
    })),
  };
}
