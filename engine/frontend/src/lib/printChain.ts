import { TRANSFER_DOC, type TransferDoc } from "../vendor/shared/transfer-vocabulary";

export type PrintTarget = {
  doc: TransferDoc;
  docNo: string;
  key: string;
};

export type DocRef = { id: string; docNo: string };

type Wire<T> = ReadonlyArray<T | null | undefined> | null | undefined;

export const PRINT_CHAIN_MAX = 5;

export type PrintChain = {
  own: PrintTarget;
  related: PrintTarget[];
  hidden: Array<{ doc: TransferDoc; count: number }>;
};

export const printChainLabel = (t: PrintTarget): string =>
  `Print ${TRANSFER_DOC[t.doc]} ${t.docNo}`;

export const printChainOverflowLabel = (h: { doc: TransferDoc; count: number }): string =>
  `+${h.count} more ${TRANSFER_DOC[h.doc]} — Open to print`;

const target = (doc: TransferDoc, docNo: string, key: string): PrintTarget => ({ doc, docNo, key });

const soTarget = (docNo: string | null | undefined): PrintTarget[] =>
  docNo ? [target("so", docNo, docNo)] : [];

const refTarget = (doc: TransferDoc, id: string | null | undefined, docNo: string | null | undefined): PrintTarget[] =>
  id && docNo ? [target(doc, docNo, id)] : [];

type Capped = { shown: PrintTarget[]; hidden: Array<{ doc: TransferDoc; count: number }> };

function capRefs(doc: TransferDoc, refs: Wire<DocRef>): Capped {
  const usable = (refs ?? []).filter((r): r is DocRef => !!r?.id && !!r.docNo);
  const shown = usable.slice(0, PRINT_CHAIN_MAX).map((r) => target(doc, r.docNo, r.id));
  const over = usable.length - shown.length;
  return { shown, hidden: over > 0 ? [{ doc, count: over }] : [] };
}

const merge = (own: PrintTarget, parts: Array<PrintTarget[] | Capped>): PrintChain => {
  const related: PrintTarget[] = [];
  const hidden: Array<{ doc: TransferDoc; count: number }> = [];
  for (const p of parts) {
    if (Array.isArray(p)) related.push(...p);
    else { related.push(...p.shown); hidden.push(...p.hidden); }
  }
  return { own, related, hidden };
};

type AssignedSo = { soDocNo: string; source?: "delivered" | "linked" | "mrp" };
const boundSos = (xs: Wire<AssignedSo>): PrintTarget[] => {
  const seen = new Set<string>();
  const out: PrintTarget[] = [];
  for (const a of xs ?? []) {
    if (!a?.soDocNo) continue;
    if (a.source !== "linked" && a.source !== "delivered") continue;
    if (seen.has(a.soDocNo)) continue;
    seen.add(a.soDocNo);
    out.push(target("so", a.soDocNo, a.soDocNo));
  }
  return out.slice(0, PRINT_CHAIN_MAX);
};

export type SoChainRow = {
  doc_no: string;
  do_refs?: Wire<DocRef>;
  si_refs?: Wire<DocRef>;
};

export function salesOrderPrintChain(r: SoChainRow): PrintChain {
  return merge(target("so", r.doc_no, r.doc_no), [
    capRefs("do", r.do_refs),
    capRefs("si", r.si_refs),
  ]);
}

export type DoChainRow = {
  id: string;
  do_number: string;
  so_doc_no?: string | null;
};

export function deliveryOrderPrintChain(r: DoChainRow): PrintChain {
  return merge(target("do", r.do_number, r.id), [soTarget(r.so_doc_no)]);
}

export type SiChainRow = {
  id: string;
  invoice_number: string;
  so_doc_no?: string | null;
  delivery_order_id?: string | null;
  do_number?: string | null;
};

export function salesInvoicePrintChain(r: SiChainRow): PrintChain {
  return merge(target("si", r.invoice_number, r.id), [
    soTarget(r.so_doc_no),
    refTarget("do", r.delivery_order_id, r.do_number),
  ]);
}

export type DrChainRow = {
  id: string;
  return_number: string;
  so_doc_no?: string | null;
  delivery_order_id?: string | null;
  do_doc_no?: string | null;
};

export function deliveryReturnPrintChain(r: DrChainRow): PrintChain {
  return merge(target("dr", r.return_number, r.id), [
    soTarget(r.so_doc_no),
    refTarget("do", r.delivery_order_id, r.do_doc_no),
  ]);
}

export type PoChainRow = {
  id: string;
  po_number: string;
  assigned_sos?: Wire<AssignedSo>;
  transfer_to_grns?: Wire<{ id: string; grnNumber: string } | string>;
};

export function purchaseOrderPrintChain(r: PoChainRow): PrintChain {
  const grnRefs: DocRef[] = [];
  for (const g of r.transfer_to_grns ?? []) {
    if (!g || typeof g === "string") continue;
    grnRefs.push({ id: g.id, docNo: g.grnNumber });
  }
  return merge(target("po", r.po_number, r.id), [
    boundSos(r.assigned_sos),
    capRefs("grn", grnRefs),
  ]);
}

type PoParent = { id: string; po_number: string } | null;
type GrnParent = { id: string; grn_number: string } | null;

const poParent = (p: PoParent | undefined): PrintTarget[] =>
  refTarget("po", p?.id, p?.po_number);
const grnParent = (g: GrnParent | undefined): PrintTarget[] =>
  refTarget("grn", g?.id, g?.grn_number);

export type GrnChainRow = {
  id: string;
  grn_number: string;
  purchase_order?: PoParent;
  assigned_sos?: Wire<AssignedSo>;
};

export function grnPrintChain(r: GrnChainRow): PrintChain {
  return merge(target("grn", r.grn_number, r.id), [
    boundSos(r.assigned_sos),
    poParent(r.purchase_order),
  ]);
}

export type PiChainRow = {
  id: string;
  invoice_number: string;
  purchase_order?: PoParent;
  grn?: GrnParent;
  assigned_sos?: Wire<AssignedSo>;
};

export function purchaseInvoicePrintChain(r: PiChainRow): PrintChain {
  return merge(target("pi", r.invoice_number, r.id), [
    boundSos(r.assigned_sos),
    poParent(r.purchase_order),
    grnParent(r.grn),
  ]);
}

export type PrChainRow = {
  id: string;
  return_number: string;
  purchase_order?: PoParent;
  grn?: GrnParent;
};

export function purchaseReturnPrintChain(r: PrChainRow): PrintChain {
  return merge(target("pr", r.return_number, r.id), [
    poParent(r.purchase_order),
    grnParent(r.grn),
  ]);
}
