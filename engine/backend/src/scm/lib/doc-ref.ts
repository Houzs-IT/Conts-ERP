export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const MAX_DOC_NUMBER_LENGTH = 64;

export type DocTable = { table: string; numberColumn: string; label: string };

export type DocIdResult = { ok: true; id: string } | { ok: false; status: 404 | 500; body: Record<string, unknown> };

export const PURCHASE_ORDER_DOC: DocTable = { table: 'purchase_orders', numberColumn: 'po_number', label: 'Purchase order' };
export const GOODS_RECEIVED_DOC: DocTable = { table: 'grns', numberColumn: 'grn_number', label: 'Goods received note' };
export const PURCHASE_INVOICE_DOC: DocTable = { table: 'purchase_invoices', numberColumn: 'invoice_number', label: 'Purchase invoice' };
export const DELIVERY_ORDER_DOC: DocTable = { table: 'delivery_orders', numberColumn: 'do_number', label: 'Delivery order' };
export const PRODUCTION_ORDER_DOC: DocTable = { table: 'production_orders', numberColumn: 'po_number', label: 'Production order' };
export const PAYMENT_VOUCHER_DOC: DocTable = { table: 'payment_vouchers', numberColumn: 'pv_number', label: 'Payment voucher' };
export const STOCK_TRANSFER_DOC: DocTable = { table: 'stock_transfers', numberColumn: 'transfer_no', label: 'Stock transfer' };
export const STOCK_TAKE_DOC: DocTable = { table: 'stock_takes', numberColumn: 'take_no', label: 'Stock take' };
export const PURCHASE_RETURN_DOC: DocTable = { table: 'purchase_returns', numberColumn: 'return_number', label: 'Purchase return' };
export const SALES_INVOICE_DOC: DocTable = { table: 'sales_invoices', numberColumn: 'invoice_number', label: 'Sales invoice' };
export const DELIVERY_RETURN_DOC: DocTable = { table: 'delivery_returns', numberColumn: 'return_number', label: 'Delivery return' };
export const CONSIGNMENT_NOTE_DOC: DocTable = { table: 'consignment_delivery_orders', numberColumn: 'do_number', label: 'Consignment note' };
export const CONSIGNMENT_RETURN_DOC: DocTable = { table: 'consignment_delivery_returns', numberColumn: 'return_number', label: 'Consignment return' };
export const PURCHASE_CONSIGNMENT_ORDER_DOC: DocTable = { table: 'purchase_consignment_orders', numberColumn: 'pc_number', label: 'Purchase consignment order' };
export const PURCHASE_CONSIGNMENT_RECEIVE_DOC: DocTable = { table: 'purchase_consignment_receives', numberColumn: 'receive_number', label: 'Purchase consignment receive' };
export const PURCHASE_CONSIGNMENT_RETURN_DOC: DocTable = { table: 'purchase_consignment_returns', numberColumn: 'return_number', label: 'Purchase consignment return' };

export async function resolveDocId(
  doc: DocTable,
  ref: string,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  scope: (q: any) => any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
): Promise<DocIdResult> {
  const value = ref.trim();
  if (UUID_RE.test(value)) return { ok: true, id: value };
  const notFound = { ok: false as const, status: 404 as const, body: { error: 'not_found', message: `${doc.label} ${value || '(blank)'} was not found.` } };
  if (!value || value.length > MAX_DOC_NUMBER_LENGTH) return notFound;
  const { data, error } = await scope(supabase.from(doc.table).select('id').eq(doc.numberColumn, value)).limit(1).maybeSingle();
  if (error) return { ok: false, status: 500, body: { error: 'load_failed', reason: String((error as { message?: unknown }).message ?? error) } };
  const id = (data as { id?: string } | null)?.id;
  return id ? { ok: true, id } : notFound;
}
