export const PO_ESTIMATE_DELIVERY_DATE_FIELDS = [
  'supplier_delivery_date_2',
  'supplier_delivery_date_3',
  'supplier_delivery_date_4',
] as const;

export const PO_ESTIMATE_DELIVERY_DATE_LABELS = [
  'Estimate Delivery Date',
  'Supplier Delivery Date 2',
  'Supplier Delivery Date 3',
] as const;

export type PoEstimateDates = {
  supplier_delivery_date_2?: string | null;
  supplier_delivery_date_3?: string | null;
  supplier_delivery_date_4?: string | null;
};

export function poEstimateDeliveryDates(
  line: PoEstimateDates,
  header: PoEstimateDates | null | undefined,
): [string | null, string | null, string | null] {
  const pick = (i: 0 | 1 | 2): string | null => {
    const field = PO_ESTIMATE_DELIVERY_DATE_FIELDS[i];
    return isoDate(line[field]) ?? isoDate(header?.[field]);
  };
  return [pick(0), pick(1), pick(2)];
}

export const PO_STATUS_WORDS: Readonly<Record<string, string>> = {
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  PARTIALLY_RECEIVED: 'Partially received',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
  ON_HOLD: 'On Hold',
};

export function poStatusWord(status: string | null | undefined, onHold: boolean | null | undefined): string | null {
  const raw = (status ?? '').trim();
  if (!raw) return null;
  const word = PO_STATUS_WORDS[raw.toUpperCase()] ?? raw;
  return onHold === true && raw.toUpperCase() !== 'ON_HOLD' ? `${word} (On Hold)` : word;
}

export const PO_LINE_LABELS = {
  docNo: 'Doc No',
  projectName: 'Project',
  soDocNo: 'SO Doc No.',
  creditorCode: 'Creditor Code',
  creditorName: 'Creditor Name',
  itemCode: 'Item Code',
  itemDescription: 'Item Description',
  itemDescription2: 'Item Description 2',
  location: 'Location',
  itemGroup: 'Item Group',
  docDate: 'Doc Date',
  remainingQty: 'Remaining Qty',
  deliveryDate: 'Delivery Date',
  estimate1: PO_ESTIMATE_DELIVERY_DATE_LABELS[0],
  estimate2: PO_ESTIMATE_DELIVERY_DATE_LABELS[1],
  estimate3: PO_ESTIMATE_DELIVERY_DATE_LABELS[2],
  erpDocNo: 'ERP Doc No',
  erpItemCode: 'ERP Item Code',
  remarks: 'Remarks',
  qty: 'Qty',
  receivedQty: 'Received Qty',
  unitPrice: 'Unit Price',
  lineTotal: 'Line Total',
  lineId: 'Line ID',
} as const;

export type PoLineLabel = (typeof PO_LINE_LABELS)[keyof typeof PO_LINE_LABELS];

const AC_ITEM_GROUP: Readonly<Record<string, string>> = {
  accessory: 'ACC',
  fabric_accessory: 'SOFA',
};

export function acItemGroup(itemGroup: string | null | undefined): string | null {
  const g = (itemGroup ?? '').trim();
  if (!g) return null;
  return AC_ITEM_GROUP[g.toLowerCase()] ?? g.toUpperCase();
}

export type PoListLine = {
  id: string;
  line_no: number | null;
  item_code: string | null;
  material_name: string | null;
  item_description: string | null;
  description2: string | null;
  notes: string | null;
  item_group: string | null;
  ac_item_group: string | null;
  supplier_sku: string | null;
  qty: number;
  received_qty: number;
  remaining_qty: number;
  unit_price_sen: number | null;
  line_total_sen: number | null;
  delivery_date: string | null;
  estimate_delivery_date_1: string | null;
  estimate_delivery_date_2: string | null;
  estimate_delivery_date_3: string | null;
  location: string | null;
  so_doc_no: string | null;
  project_name: string | null;
};

export type PoLineSource = PoEstimateDates & {
  id: string;
  line_no?: number | null;
  item_code?: string | null;
  material_name?: string | null;
  description2?: string | null;
  notes?: string | null;
  item_group?: string | null;
  supplier_sku?: string | null;
  qty?: number | string | null;
  received_qty?: number | string | null;
  unit_price_sen?: number | string | null;
  line_total_sen?: number | string | null;
  delivery_date?: string | null;
};

export function toPoListLine(
  header: PoEstimateDates | null | undefined,
  line: PoLineSource,
  ctx: {
    location: string | null;
    soDocNo: string | null;
    projectName?: string | null;
    book: { description: string | null; itemGroup: string | null } | null;
  },
): PoListLine {
  const qty = num(line.qty) ?? 0;
  const received = num(line.received_qty) ?? 0;
  const [e1, e2, e3] = poEstimateDeliveryDates(line, header);
  return {
    id: line.id,
    line_no: num(line.line_no),
    item_code: text(line.item_code),
    material_name: text(line.material_name),
    item_description: text(ctx.book?.description) ?? text(line.material_name),
    description2: text(line.description2),
    notes: text(line.notes),
    item_group: text(line.item_group),
    ac_item_group: text(ctx.book?.itemGroup) ?? acItemGroup(line.item_group),
    supplier_sku: text(line.supplier_sku),
    qty,
    received_qty: received,
    remaining_qty: Number((qty - received).toFixed(4)),
    unit_price_sen: num(line.unit_price_sen),
    line_total_sen: num(line.line_total_sen),
    delivery_date: isoDate(line.delivery_date),
    estimate_delivery_date_1: e1,
    estimate_delivery_date_2: e2,
    estimate_delivery_date_3: e3,
    location: text(ctx.location),
    so_doc_no: text(ctx.soDocNo),
    project_name: text(ctx.projectName),
  };
}

export function senToRinggit(sen: number | string | null | undefined, places: 2 | 4): number | null {
  const n = num(sen);
  if (n === null) return null;
  return Number((n / 100).toFixed(places));
}

const text = (v: string | null | undefined): string | null => {
  const s = (v ?? '').trim();
  return s === '' ? null : s;
};

const num = (v: number | string | null | undefined): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const isoDate = (v: string | null | undefined): string | null => {
  const s = text(v);
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(s);
  return m ? m[1]! : s;
};
