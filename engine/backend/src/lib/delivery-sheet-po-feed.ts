import { PO_STATUS_BUCKETS } from "../scm/lib/po-status-buckets";

export const PO_OUTSTANDING_STATUSES: readonly string[] = PO_STATUS_BUCKETS.outstanding!;

const inList = (xs: Iterable<string>) => [...xs].sort().map((s) => `'${s}'`).join(", ");

export type PoFeedRow = {
  po_id: string;
  po_number: string;
  linked_ac_docno: string | null;
  status: string;
  on_hold: boolean | null;
  so_doc_no: string | null;
  so_ac_docno: string | null;
  creditor_code: string | null;
  creditor_name: string | null;
  item_code: string | null;
  item_description: string | null;
  description2: string | null;
  location: string | null;
  item_group: string | null;
  doc_date: string | null;
  remaining_qty: number;
  delivery_date: string | null;
  supplier_delivery_date_2: string | null;
  supplier_delivery_date_3: string | null;
  supplier_delivery_date_4: string | null;
};

export type OutstandingPoRecord = {
  DocNo: string;
  ErpDocNo: string;
  SODocNo: string | null;
  CreditorCode: string | null;
  CreditorName: string | null;
  ItemCode: string | null;
  ItemDescription: string | null;
  ItemDescription2: string | null;
  Location: string | null;
  ItemGroup: string | null;
  DocDate: string | null;
  RemainingQty: number;
  DeliveryDate: string | null;
  SupplierDeliveryDate1: string | null;
  SupplierDeliveryDate2: string | null;
  SupplierDeliveryDate3: string | null;
  Status: string;
  OnHold: boolean;
};

export const FEED_OUTSTANDING_PO_SQL = `
SELECT po.id::text AS po_id,
       po.po_number,
       po.linked_ac_docno,
       po.status::text AS status,
       po.on_hold,
       so.doc_no AS so_doc_no,
       so.linked_ac_docno AS so_ac_docno,
       sup.code AS creditor_code,
       sup.name AS creditor_name,
       i.item_code,
       COALESCE(NULLIF(i.description, ''), i.material_name) AS item_description,
       i.description2,
       wh.code AS location,
       i.item_group,
       po.po_date::text AS doc_date,
       (i.qty - COALESCE(i.received_qty, 0))::int AS remaining_qty,
       COALESCE(i.delivery_date, po.expected_at)::text AS delivery_date,
       po.supplier_delivery_date_2::text AS supplier_delivery_date_2,
       po.supplier_delivery_date_3::text AS supplier_delivery_date_3,
       po.supplier_delivery_date_4::text AS supplier_delivery_date_4
  FROM scm.purchase_order_items i
  JOIN scm.purchase_orders po ON po.id = i.purchase_order_id
  LEFT JOIN scm.suppliers sup ON sup.id = po.supplier_id
  LEFT JOIN scm.warehouses wh ON wh.id = COALESCE(i.warehouse_id, po.purchase_location_id)
  LEFT JOIN scm.mfg_sales_order_items si ON si.id = i.so_item_id
  LEFT JOIN scm.mfg_sales_orders so ON so.doc_no = si.doc_no
 WHERE po.company_id = ?1
   AND po.status::text IN (${inList(PO_OUTSTANDING_STATUSES)})
   AND i.qty - COALESCE(i.received_qty, 0) > 0
 ORDER BY po.po_date, po.po_number, i.line_no NULLS FIRST, i.created_at, i.id`;

const blankToNull = (v: string | null | undefined): string | null => {
  const s = (v ?? "").trim();
  return s ? s : null;
};

export function toOutstandingPoRecord(r: PoFeedRow): OutstandingPoRecord {
  return {
    DocNo: r.linked_ac_docno ?? r.po_number,
    ErpDocNo: r.po_number,
    SODocNo: r.so_ac_docno ?? r.so_doc_no ?? null,
    CreditorCode: blankToNull(r.creditor_code),
    CreditorName: blankToNull(r.creditor_name),
    ItemCode: blankToNull(r.item_code),
    ItemDescription: blankToNull(r.item_description),
    ItemDescription2: blankToNull(r.description2),
    Location: blankToNull(r.location),
    ItemGroup: blankToNull(r.item_group),
    DocDate: r.doc_date,
    RemainingQty: Number(r.remaining_qty ?? 0),
    DeliveryDate: r.delivery_date,
    SupplierDeliveryDate1: r.supplier_delivery_date_2,
    SupplierDeliveryDate2: r.supplier_delivery_date_3,
    SupplierDeliveryDate3: r.supplier_delivery_date_4,
    Status: r.status,
    OnHold: r.on_hold === true,
  };
}

export const SHEET_PO_DATE_SLOTS = [
  ["SupplierDeliveryDate1", 2],
  ["SupplierDeliveryDate2", 3],
  ["SupplierDeliveryDate3", 4],
] as const;

export type PoHeadForSheet = {
  id: string;
  po_number: string;
  linked_ac_docno: string | null;
  status: string;
  company_id: number;
  supplier_delivery_date_2: string | null;
  supplier_delivery_date_3: string | null;
  supplier_delivery_date_4: string | null;
  sheet_doc_no: string;
};

/**
 * Binds, in order: one `?` per sheet Doc. No., then the company id. Finds each
 * PO by the sheet's AutoCount number OR the ERP number, within the secret's
 * company; unknown numbers simply return no row.
 */
export function poHeadsForSheetSql(docCount: number): string {
  const values = Array.from({ length: docCount }, () => "(?::text)").join(", ");
  return `
SELECT po.id::text AS id,
       po.po_number,
       po.linked_ac_docno,
       po.status::text AS status,
       po.company_id,
       po.supplier_delivery_date_2::text AS supplier_delivery_date_2,
       po.supplier_delivery_date_3::text AS supplier_delivery_date_3,
       po.supplier_delivery_date_4::text AS supplier_delivery_date_4,
       v.sheet_doc_no
  FROM (VALUES ${values}) AS v(sheet_doc_no)
  JOIN scm.purchase_orders po
    ON (po.linked_ac_docno = v.sheet_doc_no OR po.po_number = v.sheet_doc_no)
 WHERE po.company_id = ?`;
}
