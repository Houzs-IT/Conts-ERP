export const SO_LABELS = {
  docNo: 'Doc. No.',
  date: 'Date',
  ref: 'Ref.',
  agent: 'Agent',
  debtorCode: 'Debtor Code',
  debtorName: 'Debtor Name',
  branding: 'BRANDING',
  currency: 'Curr. Code',
  total: 'Total',
  localTotal: 'Local Total',
  balance: 'BALANCE',
  processingDate: 'Processing Date',
  salesExemptionExpiryDate: 'Sales Exemption Expiry Date',
  venue: 'VENUE',
  remark2: 'Remark 2',
  remark4: 'Remark 4',
  note: 'Note',
  phone: 'Phone',
  cancelled: 'Cancelled',
  payment: 'PAYEMENT',
  itemGroup: 'Item Group',
  itemCode: 'Item Code',
  detailDescription: 'Detail Description',
  detailDescription2: 'Detail Description 2',
  uom: 'UOM',
  location: 'Location',
  qty: 'Qty',
  unitPrice: 'Unit Price',
  discount: 'Discount',
  lineTotal: 'Total (Inc)',
  deliveryDate: 'Delivery Date',
  poDocNo: 'PO Doc No.',
  deliveredQty: 'Delivered Qty',
  returnedQty: 'Returned Qty',
  remainingQty: 'Remaining Qty',
  onDeliveryOrderQty: 'On Delivery Order Qty',
  stockStatus: 'Stock Status',
  doNo: 'DO No.',
  poDeliveryDate: 'PO Delivery Date',
  remarks: 'Remarks',
  erpDocNo: 'ERP Doc No',
  erpItemCode: 'ERP Item Code',
  lineId: 'Line ID',
} as const;

export const SO_DEFAULT_COLUMNS = [
  SO_LABELS.date, SO_LABELS.docNo, SO_LABELS.ref, SO_LABELS.agent, SO_LABELS.debtorName, SO_LABELS.branding,
  SO_LABELS.currency, SO_LABELS.total, SO_LABELS.location, SO_LABELS.balance, SO_LABELS.processingDate,
  SO_LABELS.salesExemptionExpiryDate, SO_LABELS.itemGroup, SO_LABELS.itemCode, SO_LABELS.detailDescription,
  SO_LABELS.detailDescription2, SO_LABELS.uom, SO_LABELS.unitPrice, SO_LABELS.qty, SO_LABELS.venue,
] as const;

export type SoListLine = {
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
  unit_price_sen: number | null;
  discount_sen: number | null;
  total_sen: number | null;
  delivery_date: string | null;
  remark: string | null;
  stock_status: string | null;
  delivered_qty: number | null;
  returned_qty: number | null;
  remaining_qty: number | null;
  on_delivery_order_qty: number;
  do_nos: string[];
  po_nos: string[];
  po_delivery_date: string | null;
};

export type SoBookHeader = {
  ac_doc_no: string | null;
  ac_debtor_code: string | null;
  ac_agent: string | null;
  ac_venue: string | null;
  ac_branding: string | null;
};

export function senToRinggit(sen: number | string | null | undefined, places: number): number | null {
  if (sen === null || sen === undefined || sen === '') return null;
  const n = Number(sen);
  return Number.isFinite(n) ? Number((n / 100).toFixed(places)) : null;
}

export const SO_STATUS_WORDS: Readonly<Record<string, string>> = {
  DRAFT: 'Draft',
  CONFIRMED: 'Submitted',
  CANCELLED: 'Cancelled',
  CANCEL: 'Cancelled',
  INVOICED: 'Invoiced',
  DELIVERED: 'Delivered',
  COMPLETED: 'Completed',
  CLOSED: 'Closed',
  IN_PRODUCTION: 'In Production',
  READY_TO_SHIP: 'Ready to Ship',
  SHIPPED: 'Shipped',
  ON_HOLD: 'On Hold',
};

export type SoDeliveryState = 'none' | 'partial' | 'full';
export type SoLifecycleState = 'none' | 'delivered' | 'invoiced' | 'returned';

const SO_TERMINAL = ['CANCELLED', 'CLOSED', 'ON_HOLD'];

export function soListStatusWord(
  status: string | null | undefined,
  deliveryState: SoDeliveryState | null,
  lifecycleState: SoLifecycleState | null,
  onHold: boolean | null,
): string | null {
  const raw = (status ?? '').trim();
  if (!raw) return null;
  const stored = SO_STATUS_WORDS[raw.toUpperCase()] ?? raw;
  let word = stored;
  if (!SO_TERMINAL.includes(raw)) {
    if (lifecycleState === 'returned') word = 'Delivery Return';
    else if (lifecycleState === 'invoiced') word = 'Invoiced';
    else if (lifecycleState === 'delivered') word = deliveryState === 'partial' ? 'Partially Delivered' : 'Delivered';
    else if (deliveryState === 'partial') word = 'Partially Delivered';
    else if (deliveryState === 'full') word = 'Delivered';
  }
  return onHold === true && raw.toUpperCase() !== 'ON_HOLD' ? `${word} (On Hold)` : word;
}
