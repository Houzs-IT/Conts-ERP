import { type Env, json, fail, nowIso } from './db';
import { requireSession } from './auth';
import { readEngineRows } from './scmEngine';

type EngineRow = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');
const sen = (value: unknown): number => {
  const amount = typeof value === 'string' ? Number(value) : value;
  return typeof amount === 'number' && Number.isFinite(amount) ? Math.round(amount) : 0;
};
const embedded = (value: unknown): EngineRow => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as EngineRow : {});

export function salesOrderOfEngine(row: EngineRow) {
  const totalSen = sen(row.local_total_sen);
  const paidSen = sen(row.paid_total_sen);
  return {
    id: text(row.doc_no), docNo: text(row.doc_no), customerName: text(row.debtor_name), customerPo: text(row.customer_so_no),
    soDate: text(row.so_date), targetDate: text(row.customer_delivery_date), status: text(row.status), currency: text(row.currency),
    totalSen, paidSen, outstandingSen: row.balance_sen_live === undefined || row.balance_sen_live === null ? Math.max(0, totalSen - paidSen) : Math.max(0, sen(row.balance_sen_live)),
  };
}

export function salesInvoiceOfEngine(row: EngineRow) {
  const totalSen = sen(row.total_sen);
  const paidSen = sen(row.paid_sen);
  return {
    id: text(row.id), invoiceNumber: text(row.invoice_number), customerName: text(row.debtor_name), invoiceDate: text(row.invoice_date),
    dueDate: text(row.due_date), currency: text(row.currency), subtotalSen: sen(row.subtotal_sen), taxSen: sen(row.tax_sen), totalSen, paidSen,
    outstandingSen: Math.max(0, totalSen - paidSen), status: text(row.status), doNumber: text(row.do_number), soDocNo: text(row.so_doc_no),
  };
}

export function purchaseInvoiceOfEngine(row: EngineRow) {
  const totalSen = sen(row.total_sen);
  const paidSen = sen(row.paid_sen);
  const supplier = embedded(row.supplier);
  return {
    id: text(row.id), invoiceNumber: text(row.invoice_number), supplierInvoiceRef: text(row.supplier_invoice_ref), supplierId: text(row.supplier_id),
    invoiceDate: text(row.invoice_date), dueDate: text(row.due_date), currency: text(row.currency), subtotalSen: sen(row.subtotal_sen), taxSen: sen(row.tax_sen),
    totalSen, paidSen, outstandingSen: Math.max(0, totalSen - paidSen), status: text(row.status),
    supplierCode: text(supplier.code), supplierName: text(supplier.name), grnNumber: text(embedded(row.grn).grn_number), poNumber: text(embedded(row.purchase_order).po_number),
  };
}

export function purchaseOrderOfEngine(row: EngineRow) {
  const supplier = embedded(row.supplier);
  return {
    id: text(row.id), poNumber: text(row.po_number), supplierId: text(row.supplier_id), status: text(row.status), poDate: text(row.po_date),
    expectedAt: text(row.expected_at), currency: text(row.currency), subtotalSen: sen(row.subtotal_sen), taxSen: sen(row.tax_sen), totalSen: sen(row.total_sen),
    receivedAt: text(row.received_at), supplierCode: text(supplier.code), supplierName: text(supplier.name),
  };
}

export interface EngineList<Shaped> {
  enginePath: string;
  rowsKey: string;
  shape: (row: EngineRow) => Shaped;
  searchOf: (shaped: Shaped) => string[];
  supplierIdOf?: (shaped: Shaped) => string;
}

export function filterShaped<Shaped>(list: EngineList<Shaped>, shapedRows: Shaped[], search: string, supplierId: string): Shaped[] {
  const needle = search.trim().toLowerCase();
  return shapedRows.filter(shaped =>
    (!needle || list.searchOf(shaped).some(field => field.toLowerCase().includes(needle)))
    && (!supplierId || !list.supplierIdOf || list.supplierIdOf(shaped) === supplierId));
}

// The old built-in tables behind these paths are empty since the engine took over; the AI Connector still reads these paths.
export async function respondWithEngineList<Shaped>(request: Request, env: Env, list: EngineList<Shaped>): Promise<Response> {
  const { session, response } = await requireSession(request, env);
  if (!session) return response ?? fail('UNAUTHENTICATED', 'Sign in again.', 401);
  const url = new URL(request.url);
  const status = (url.searchParams.get('status') ?? '').trim();
  const engineQuery = /^[A-Z_]{1,40}$/.test(status) ? `?status=${status}` : '';
  const read = await readEngineRows(env, session, `${list.enginePath}${engineQuery}`, list.rowsKey);
  if (!read.ok && read.status === 501) return json({ generatedAt: nowIso(), source: 'none', data: [] });
  if (!read.ok) return fail(read.status === 403 ? 'FORBIDDEN' : read.status === 501 ? 'NOT_CONFIGURED' : 'ENGINE_UNREACHABLE', read.message, read.status);
  const shapedRows = filterShaped(list, read.rows.map(list.shape), url.searchParams.get('search') ?? '', (url.searchParams.get('supplierId') ?? '').trim());
  return json({ generatedAt: nowIso(), source: 'engine', data: shapedRows });
}

export const SALES_ORDERS_LIST: EngineList<ReturnType<typeof salesOrderOfEngine>> = {
  enginePath: 'mfg-sales-orders', rowsKey: 'salesOrders', shape: salesOrderOfEngine,
  searchOf: order => [order.docNo, order.customerName, order.customerPo],
};
export const SALES_INVOICES_LIST: EngineList<ReturnType<typeof salesInvoiceOfEngine>> = {
  enginePath: 'sales-invoices', rowsKey: 'salesInvoices', shape: salesInvoiceOfEngine,
  searchOf: invoice => [invoice.invoiceNumber, invoice.customerName],
};
export const PURCHASE_INVOICES_LIST: EngineList<ReturnType<typeof purchaseInvoiceOfEngine>> = {
  enginePath: 'purchase-invoices', rowsKey: 'purchaseInvoices', shape: purchaseInvoiceOfEngine,
  searchOf: invoice => [invoice.invoiceNumber, invoice.supplierInvoiceRef, invoice.supplierName], supplierIdOf: invoice => invoice.supplierId,
};
export const PURCHASE_ORDERS_LIST: EngineList<ReturnType<typeof purchaseOrderOfEngine>> = {
  enginePath: 'mfg-purchase-orders', rowsKey: 'purchaseOrders', shape: purchaseOrderOfEngine,
  searchOf: order => [order.poNumber, order.supplierName, order.supplierCode], supplierIdOf: order => order.supplierId,
};
