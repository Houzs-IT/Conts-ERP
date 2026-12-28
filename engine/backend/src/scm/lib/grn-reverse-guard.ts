/* company-scope-file: this module WRITES NOTHING. Its one read is a balance
   lookup pinned to the warehouse the caller resolved under its own company
   predicate, and its answer is a refusal or null — no row is returned and none
   is written, so there is nothing here for a company predicate to protect. */
import { computeVariantKey, isServiceLine, type VariantAttrs } from '../shared';
import { pgrestIn } from './pgrest-in-list';

export async function grnReverseWouldGoNegative(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- unchanged from grns.ts: the PostgREST-shaped client has no honest type until schema.pg.ts covers the SCM tables.
  sb: any,
  warehouseId: string | null,
  lines: Array<{ qty_accepted: number | null; item_code: string; item_group?: string | null; variants?: VariantAttrs | null }>,
  grnId?: string | null,
): Promise<{ error: string; message: string } | null> {
  if (!warehouseId) return null;
  const needByBucket = new Map<string, { item_code: string; variant_key: string; need: number }>();
  for (const l of lines) {
    /* SERVICE lines never entered inventory, so they cannot be reversed out of
       it. The POST path skips them and this guard did not, which made a
       landed-cost GRN impossible to cancel: a freight line produces no IN, so
       onHand 0 < need 1 and the cancel returned 409 grn_consumed_downstream,
       naming a cause that does not exist. It also blocked the warehouse relocate
       and the line's own deletion. Counting it as stock is a live hazard too:
       the movement build would write an OUT for a non-stock SKU. */
    if (isServiceLine({ itemGroup: l.item_group ?? null, itemCode: l.item_code })) continue;
    const qty = Number(l.qty_accepted ?? 0);
    if (qty <= 0) continue;
    const variant_key = computeVariantKey(l.item_group, l.variants ?? null);
    const k = `${l.item_code}::${variant_key}`;
    const cur = needByBucket.get(k) ?? { item_code: l.item_code, variant_key, need: 0 };
    cur.need += qty;
    needByBucket.set(k, cur);
  }
  if (needByBucket.size === 0) return null;

  const itemCodes = [...new Set([...needByBucket.values()].map((b) => b.item_code))];
  const { data: balRows, error } = await pgrestIn(sb
    .from('inventory_balances')
    .select('item_code, variant_key, qty')
    .eq('warehouse_id', warehouseId), 'item_code', itemCodes);
  if (error) return null;
  const onHand = new Map<string, number>();
  for (const r of (balRows ?? []) as Array<{ item_code: string; variant_key: string | null; qty: number | null }>) {
    onHand.set(`${r.item_code}::${r.variant_key ?? ''}`, Number(r.qty ?? 0));
  }
  const ownLeft = new Map<string, number>();
  if (grnId) {
    const { data: lots, error: lotErr } = await pgrestIn(sb
      .from('inventory_lots')
      .select('item_code, variant_key, qty_remaining')
      .eq('warehouse_id', warehouseId)
      .eq('source_doc_type', 'GRN')
      .eq('source_doc_id', grnId), 'item_code', itemCodes);
    if (!lotErr) {
      for (const r of (lots ?? []) as Array<{ item_code: string; variant_key: string | null; qty_remaining: number | null }>) {
        const k = `${r.item_code}::${r.variant_key ?? ''}`;
        ownLeft.set(k, (ownLeft.get(k) ?? 0) + Number(r.qty_remaining ?? 0));
      }
    }
  }
  for (const [k, b] of needByBucket) {
    const have = onHand.get(k) ?? 0;
    if (have < b.need && (ownLeft.get(k) ?? 0) < b.need) {
      return {
        error: 'grn_consumed_downstream',
        message: 'Received goods were already consumed downstream (shipped / used in production) — cannot reverse this GRN. Make a Purchase Return instead.',
      };
    }
  }
  return null;
}
