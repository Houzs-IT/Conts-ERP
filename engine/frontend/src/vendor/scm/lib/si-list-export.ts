import { authedFetch } from './authed-fetch';
import { ExportTruncatedError } from './po-list-export';
import { senToRinggit } from './grn-list-export';

export { senToRinggit };

export type SiListFilterParams = { from?: string; to?: string; status?: string; q?: string; sort?: string; debtorNames?: string[]; currencies?: string[] };

export function siListParams(f: SiListFilterParams): URLSearchParams {
  const usp = new URLSearchParams();
  if (f.from) usp.set('from', f.from);
  if (f.to) usp.set('to', f.to);
  if (f.status) usp.set('status', f.status);
  if (f.q && f.q.trim()) usp.set('q', f.q.trim());
  if (f.sort) usp.set('sort', f.sort);
  if (f.debtorNames && f.debtorNames.length) usp.set('debtorNames', JSON.stringify(f.debtorNames));
  if (f.currencies && f.currencies.length) usp.set('currencies', JSON.stringify(f.currencies));
  return usp;
}

const withQuery = (path: string, usp: URLSearchParams) => (usp.toString() ? `${path}?${usp.toString()}` : path);

export type SiListLine = {
  id: string;
  item_code: string | null;
  ac_item_code: string | null;
  book_description: string | null;
  book_item_group: string | null;
  book_uom: string | null;
  description: string | null;
  description2: string | null;
  remarks: string | null;
  item_group: string | null;
  uom: string | null;
  location: string | null;
  qty: number;
  unit_price_sen: number | null;
  discount_sen: number | null;
  line_total_sen: number | null;
  delivery_date: string | null;
  do_no: string | null;
};

export const SI_LABELS = {
  docNo: 'Doc No',
  docDate: 'Doc Date',
  debtorCode: 'Debtor Code',
  debtorName: 'Debtor Name',
  agent: 'Agent',
  currCode: 'Curr. Code',
  currRate: 'Curr. Rate',
  inclusive: 'Inclusive?',
  subTotalEx: 'SubTotal (ex)',
  tax: 'Tax',
  total: 'Total',
  localTotal: 'Local Total',
  cancelled: 'Cancelled',
  itemCode: 'Item Code',
  detailDescription: 'Detail Description',
  detailDescription2: 'Detail Description 2',
  uom: 'UOM',
  location: 'Location',
  projNo: 'Proj No',
  qty: 'Qty',
  unitPrice: 'Unit Price',
  discount: 'Discount',
  lineTotal: 'Total',
  taxCode: 'Tax Code',
  lineTax: 'Tax',
  totalEx: 'Total (Ex)',
  totalInc: 'Total (Inc)',
  desc2: 'Desc2',
  itemGroup: 'Item Group',
  deliveryDate: 'Delivery Date',
  ref: 'Ref',
  erpDocNo: 'ERP Doc No',
  erpItemCode: 'ERP Item Code',
  doNo: 'DO No.',
  remarks: 'Remarks',
  lineId: 'Line ID',
} as const;

export const SI_AC_COLUMN_KEYS = [
  'ac_doc_no', 'invoice_date', 'debtor_code', 'debtor_name', 'agent', 'currency', 'exchange_rate', 'inclusive',
  'subtotal', 'tax', 'amount', 'local_total', 'cancelled', 'item_code', 'detail_description', 'detail_description_2',
  'uom', 'location', 'proj_no', 'qty', 'unit_price', 'discount', 'line_total', 'tax_code', 'line_tax', 'total_ex',
  'total_inc', 'desc2',
] as const;

export async function fetchSiExportRows<T extends { id: string; lines?: SiListLine[] }>(
  f: SiListFilterParams,
  _need: { exportKeys: string[]; filterKeys: string[] },
): Promise<T[]> {
  const body = await authedFetch<{ salesInvoices?: T[]; total: number; truncated: boolean }>(
    withQuery('/sales-invoices/export/rows', siListParams(f)),
  );
  if (body.truncated) throw new ExportTruncatedError('sales invoices');
  return body.salesInvoices ?? [];
}
