import { buildVariantSummary } from '../shared';
import { variantsForCompare } from './amendment-noop-lines';
import { deriveMfgPoUnitCost } from './po-pricing';
import { supplierSkuFor } from './po-line-supplier-sku';

type Sb = { from: (t: string) => any }; // eslint-disable-line @typescript-eslint/no-explicit-any

export type RevisedSoLine = {
  item_code: string | null; item_group: string | null; qty: number | null;
  variants: Record<string, unknown> | null; warehouse_id: string | null;
  line_delivery_date: string | null; description: string | null;
  photo_urls: string[] | null;
};

export type PoLineRederive = {
  patch: Record<string, unknown>;
  priorCode: string;
  warnings: string[];
};

export async function rederivePoLineFromSoLine(
  sb: Sb,
  args: {
    poLineId: string;
    currentQty: number | null;
    po: { po_number: string; supplier_id: string | null; company_id: number | null };
    soCompanyId: number | null;
    revised: RevisedSoLine;
  },
): Promise<PoLineRederive> {
  const { po, revised } = args;
  const warnings: string[] = [];
  const { data: existing, error: exErr } = await sb
    .from('purchase_order_items')
    .select('item_code, material_name, discount_sen, photo_urls, supplier_sku, unit_price_sen, variants')
    .eq('id', args.poLineId)
    .maybeSingle();
  if (exErr) throw new Error(`reviseBoundPo: PO line load failed: ${exErr.message}`);
  const discountSen = Number((existing as { discount_sen?: number } | null)?.discount_sen ?? 0);
  const qty = revised.qty != null ? Math.max(1, revised.qty) : Number(args.currentQty ?? 1);
  const itemGroup = revised.item_group;
  const variants = revised.variants;
  const itemCode = (revised.item_code || '').trim()
    || String((existing as { item_code?: string } | null)?.item_code ?? '');
  const itemName =
    (revised.description || '').trim()
    || String((existing as { material_name?: string } | null)?.material_name ?? '').trim()
    || itemCode;
  /* HC-0095 (Mr Lim, 2026-10-15): the cost follows the SPEC, not the approval.
     reviseBoundPo re-derives every surviving line on the PO, so re-pricing a
     line whose code and variants did not move reset a price the purchaser had
     negotiated on the PO to the binding's list cost. Only a line whose code or
     variants this patch changes is re-priced; a qty-only change keeps the
     unit price and re-totals. */
  const ex = existing as { item_code?: string | null; unit_price_sen?: number | null; variants?: unknown } | null;
  const specMoved = itemCode !== String(ex?.item_code ?? '').trim()
    || variantsForCompare(variants ?? null) !== variantsForCompare(ex?.variants ?? null);
  const unitPriceSen = !specMoved && ex?.unit_price_sen != null
    ? Number(ex.unit_price_sen)
    : await deriveMfgPoUnitCost(sb, {
      supplierId: po.supplier_id ?? '',
      itemCode:   itemCode,
      itemGroup,
      variants:   variants ?? null,
    });

  const poOwnedPhotos = ((existing as { photo_urls?: string[] | null } | null)?.photo_urls ?? [])
    .filter((k) => String(k).startsWith('po-items/'));
  const rederivedPhotos: string[] = [];
  for (const k of [...poOwnedPhotos, ...(revised.photo_urls ?? [])]) {
    if (!rederivedPhotos.includes(k)) rederivedPhotos.push(k);
  }

  const priorCode = String((existing as { item_code?: string } | null)?.item_code ?? '').trim();
  const codeMovedPatch: { supplier_sku?: string | null; description?: string } = {};
  if (itemCode !== priorCode) {
    codeMovedPatch.description = (revised.description || '').trim() || itemCode;
    codeMovedPatch.supplier_sku = await supplierSkuFor(sb, {
      supplierId: po.supplier_id, itemCode, companyId: po.company_id ?? args.soCompanyId,
    });
    if (codeMovedPatch.supplier_sku == null) {
      warnings.push(`${itemName} on purchase order ${po.po_number} changed to an item this supplier has no code for, so its supplier code was cleared. Set the supplier's code for it before sending the purchase order.`);
    }
  }

  return {
    priorCode,
    warnings,
    patch: {
      qty,
      item_code:        itemCode,
      material_name:    itemName,
      ...codeMovedPatch,
      unit_price_sen: unitPriceSen,
      line_total_sen: qty * unitPriceSen - discountSen,
      item_group:       itemGroup,
      variants,
      description2:     buildVariantSummary(String(itemGroup ?? ''), variants ?? null) || null,
      warehouse_id:     revised.warehouse_id,
      delivery_date:    revised.line_delivery_date,
      photo_urls:       rederivedPhotos,
    },
  };
}
