export const DO_LABELS = {
  docNo: 'Doc No',
  docDate: 'Doc Date',
  ref: 'Ref',
  debtorCode: 'Debtor Code',
  debtorName: 'Debtor Name',
  agent: 'Agent',
  currency: 'Curr. Code',
  itemCode: 'Item Code',
  detailDescription: 'Detail Description',
  detailDescription2: 'Detail Description 2',
  uom: 'UOM',
  location: 'Location',
  qty: 'Qty',
  poDocNo: 'PO Doc No.',
  itemGroup: 'Item Group',
  invoicedQty: 'Invoiced Qty',
  returnedQty: 'Returned Qty',
  uninvoicedQty: 'Uninvoiced Qty',
  m3: 'm³',
  deliveryDate: 'Delivery Date',
  soDocNo: 'SO Doc No.',
  invoiceNo: 'Invoice No.',
  remarks: 'Remarks',
  driver: 'Driver',
  vehicle: 'Vehicle',
  erpDocNo: 'ERP Doc No',
  erpItemCode: 'ERP Item Code',
  lineId: 'Line ID',
} as const;

export const DO_DEFAULT_COLUMNS = [
  DO_LABELS.docNo, DO_LABELS.docDate, DO_LABELS.debtorCode, DO_LABELS.debtorName, DO_LABELS.agent,
  DO_LABELS.currency, DO_LABELS.itemCode, DO_LABELS.detailDescription, DO_LABELS.detailDescription2,
  DO_LABELS.uom, DO_LABELS.location, DO_LABELS.qty, DO_LABELS.poDocNo, DO_LABELS.itemGroup,
] as const;

export type DoListLine = {
  id: string;
  line_no: number | null;
  item_code: string | null;
  erp_item_code: string | null;
  description: string | null;
  description2: string | null;
  item_group: string | null;
  uom: string | null;
  location: string | null;
  qty: number;
  m3: number | null;
  delivery_date: string | null;
  remark: string | null;
  invoiced_qty: number | null;
  returned_qty: number | null;
  uninvoiced_qty: number | null;
  so_doc_no: string | null;
  invoice_nos: string[];
  po_nos: string[];
};

export type DoBookHeader = {
  ac_doc_no: string | null;
  ac_debtor_code: string | null;
  ac_agent: string | null;
};

export const DO_STATUS_WORDS: Readonly<Record<string, string>> = {
  DRAFT: 'Draft delivery',
  LOADED: 'Confirmed',
  DISPATCHED: 'Loaded',
  IN_TRANSIT: 'In transit',
  SIGNED: 'Delivered',
  DELIVERED: 'Delivered',
  INVOICED: 'Invoiced',
  COMPLETED: 'Completed',
  CANCELLED: 'Cancelled',
  CANCEL: 'Cancelled',
};

export function doStatusWord(status: string | null | undefined, onHold: boolean | null): string | null {
  const raw = (status ?? '').trim();
  if (!raw) return null;
  const word = DO_STATUS_WORDS[raw.toUpperCase()] ?? raw;
  return onHold === true ? `${word} (On Hold)` : word;
}
