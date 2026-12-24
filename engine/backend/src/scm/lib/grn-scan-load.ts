import type { SupabaseClient as SupabaseClientGeneric } from '@supabase/supabase-js';
import { isDocumentHeld } from './document-hold';
import { paginateAll } from './paginate-all';
import { RECEIVABLE_PO_STATUSES } from './source-document-gates';
import type { OpenPoLine, SupplierSkuBinding } from './grn-scan-match';

type SupabaseClient = SupabaseClientGeneric<any, any, any>;

export async function loadOpenPoLines(
  svc: SupabaseClient,
  companyId: number | null,
): Promise<OpenPoLine[]> {
  let q = svc
    .from('purchase_order_items')
    .select(`
      id, purchase_order_id, item_code, material_name, supplier_sku, qty, received_qty,
      po:purchase_orders!inner ( id, po_number, supplier_id, status, on_hold, company_id )
    `)
    .in('purchase_orders.status', RECEIVABLE_PO_STATUSES as unknown as string[]);
  if (companyId != null) q = q.eq('company_id', companyId);
  const { data, error } = await q.limit(5000);
  if (error) throw new Error(`load open PO lines failed: ${error.message}`);

  type Row = {
    id: string; purchase_order_id: string; item_code: string | null;
    material_name: string | null; supplier_sku: string | null;
    qty: number | null; received_qty: number | null;
    po: { id: string; po_number: string; supplier_id: string | null; status: string | null; on_hold: boolean | null } | null;
  };
  const out: OpenPoLine[] = [];
  for (const r of ((data ?? []) as unknown as Row[])) {
    if (!r.po || isDocumentHeld(r.po)) continue;
    const remaining = (r.qty ?? 0) - (r.received_qty ?? 0);
    if (remaining <= 0) continue;
    out.push({
      poItemId: r.id,
      poId: r.purchase_order_id,
      poNumber: r.po.po_number,
      supplierId: r.po.supplier_id ?? null,
      itemCode: r.item_code ?? '',
      materialName: r.material_name ?? null,
      supplierSku: r.supplier_sku ?? null,
      remaining,
    });
  }
  return out;
}

export async function loadSupplierBindings(
  svc: SupabaseClient,
  companyId: number | null,
): Promise<SupplierSkuBinding[]> {
  const { data, error } = await paginateAll((from, to) => {
    let q = svc
      .from('supplier_material_bindings')
      .select('supplier_sku, ac_item_code, item_code');
    if (companyId != null) q = q.eq('company_id', companyId);
    return q.order('id').range(from, to);
  });
  if (error) throw new Error(`load supplier bindings failed: ${error.message}`);
  type Row = { supplier_sku: string | null; ac_item_code: string | null; item_code: string | null };
  const out: SupplierSkuBinding[] = [];
  for (const r of ((data ?? []) as unknown as Row[])) {
    const itemCode = (r.item_code ?? '').trim();
    if (!itemCode) continue;
    if (!r.supplier_sku && !r.ac_item_code) continue;
    out.push({ supplierSku: r.supplier_sku ?? null, acItemCode: r.ac_item_code ?? null, itemCode });
  }
  return out;
}
