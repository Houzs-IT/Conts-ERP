import type { FieldChange } from './so-audit';
import { buildVariantSummary } from '../shared/variant-summary';

const DERIVED_FROM_REPORTED = new Set([
  'total_sen', 'total_inc_sen', 'balance_sen', 'line_cost_sen', 'line_margin_sen',
]);

const LABEL: Record<string, string> = {
  qty: 'qty',
  unit_price_sen: 'unitPriceSen',
  discount_sen: 'discountSen',
  unit_cost_sen: 'unitCostSen',
  item_code: 'itemCode',
  item_group: 'itemGroup',
  description: 'description',
  description2: 'description2',
  uom: 'uom',
  remark: 'remark',
  cancelled: 'cancelled',
  line_delivery_date: 'lineDeliveryDate',
  line_delivery_date_overridden: 'lineDeliveryDateOverridden',
  warehouse_id: 'warehouseId',
  divan_price_sen: 'divanPriceSen',
  leg_price_sen: 'legPriceSen',
  special_order_price_sen: 'specialOrderPriceSen',
  custom_specials: 'customSpecials',
};

function scalarChanged(from: unknown, to: unknown): boolean {
  const a = from == null ? '' : String(from);
  const b = to == null ? '' : String(to);
  return a !== b;
}

export function soLineFieldChanges(
  prevRow: Record<string, unknown>,
  updates: Record<string, unknown>,
): FieldChange[] {
  const out: FieldChange[] = [];
  const push = (field: string, from: unknown, to: unknown) => {
    out.push({ field, from: from ?? null, to: to ?? null });
  };

  for (const [col, toVal] of Object.entries(updates)) {
    if (DERIVED_FROM_REPORTED.has(col)) continue;
    if (col === 'variants') continue;
    if (scalarChanged(prevRow[col], toVal)) push(LABEL[col] ?? col, prevRow[col], toVal);
  }

  if (updates['variants'] !== undefined) {
    const group = String((updates['item_group'] ?? prevRow['item_group']) ?? '');
    const before = (prevRow['variants'] ?? null) as Record<string, unknown> | null;
    const after = (updates['variants'] ?? null) as Record<string, unknown> | null;
    const beforeSummary = buildVariantSummary(group, before) || '';
    const afterSummary = buildVariantSummary(group, after) || '';
    if (beforeSummary !== afterSummary) {
      push('spec', beforeSummary || null, afterSummary || null);
    } else if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) {
      const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort();
      for (const k of keys) {
        const a = (before ?? {})[k];
        const b = (after ?? {})[k];
        if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) push(`variants.${k}`, a, b);
      }
    }
  }

  return out;
}
