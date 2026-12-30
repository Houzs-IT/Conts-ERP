/* Taking goods off the racks they stand on. Two rules, both from Houzs (#6236, #6493):
   - a rack row is changed only while it still holds the quantity that was read. Two deliveries reading the same row at once
     each wrote "what I read less mine", so the second undid the first and units stayed on the rack that had left;
   - goods come off a row of the same variant, then off a row whose variant was never recorded, never off another variant. */
import { scopeToCompanyIdOrOpen } from './companyScope';

export type RackWant = { itemCode: string; variantKey: string; qty: number; rackIds: readonly string[] };
type Placement = { id: string; rack_id: string; item_code: string; variant_key: string | null; qty: number; stocked_in_date: string | null };
type Pick = { want: number; row: Placement; take: number };

/** Which rows give up what, in line order and oldest first; two lines of one product share the rows. */
export function planRackTakes(rows: readonly Placement[], wants: readonly RackWant[]): Pick[] {
  const left = new Map(rows.map((r) => [r.id, Number(r.qty)]));
  const picks: Pick[] = [];
  wants.forEach((w, want) => {
    const racks = new Set(w.rackIds);
    const mine = rows.filter((r) => r.item_code === w.itemCode && racks.has(r.rack_id));
    const same = mine.filter((r) => (r.variant_key ?? '') === w.variantKey);
    const unrecorded = w.variantKey === '' ? [] : mine.filter((r) => (r.variant_key ?? '') === '');
    let need = w.qty;
    for (const row of [...same, ...unrecorded]) {
      const take = Math.min(left.get(row.id) ?? 0, need);
      if (take <= 0) continue;
      left.set(row.id, (left.get(row.id) ?? 0) - take);
      picks.push({ want, row, take });
      need -= take;
    }
  });
  return picks;
}

/** What each want took from each rack. Rows another document changed in between are read again, up to three times. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM routes carry an untyped supabase-js client
export async function takeOffRacks(sb: any, companyId: number | null, wants: readonly RackWant[]): Promise<Array<Map<string, number>>> {
  const out = wants.map(() => new Map<string, number>());
  let open = wants.map((w) => ({ ...w }));
  for (let attempt = 0; attempt < 3; attempt++) {
    const need = open.filter((w) => w.qty > 0 && w.rackIds.length > 0);
    if (need.length === 0) break;
    const { data } = await scopeToCompanyIdOrOpen(sb.from('warehouse_rack_items')
      .select('id, rack_id, item_code, variant_key, qty, stocked_in_date')
      .in('rack_id', [...new Set(need.flatMap((w) => w.rackIds))]).in('item_code', [...new Set(need.map((w) => w.itemCode))]), companyId)
      .order('stocked_in_date', { ascending: true });
    const picks = planRackTakes((data ?? []) as Placement[], open);
    if (picks.length === 0) break;

    // One write per (quantity read, quantity left), however many rows share it.
    const groups = new Map<string, { from: number; to: number; ids: string[] }>();
    const takenOf = new Map<string, { row: Placement; take: number }>();
    for (const p of picks) takenOf.set(p.row.id, { row: p.row, take: (takenOf.get(p.row.id)?.take ?? 0) + p.take });
    for (const { row, take } of takenOf.values()) {
      const from = Number(row.qty);
      const key = `${from}>${from - take}`;
      const g = groups.get(key) ?? { from, to: from - take, ids: [] };
      g.ids.push(row.id);
      groups.set(key, g);
    }
    const changed = new Set<string>();
    for (const g of groups.values()) {
      const write = g.to <= 0 ? sb.from('warehouse_rack_items').delete() : sb.from('warehouse_rack_items').update({ qty: g.to });
      const { data: hit } = await scopeToCompanyIdOrOpen(write.in('id', g.ids).eq('qty', g.from), companyId).select('id');
      for (const r of (hit ?? []) as Array<{ id: string }>) changed.add(r.id);
    }
    for (const p of picks) {
      if (!changed.has(p.row.id)) continue;
      const m = out[p.want]!;
      m.set(p.row.rack_id, (m.get(p.row.rack_id) ?? 0) + p.take);
      open = open.map((w, i) => (i === p.want ? { ...w, qty: w.qty - p.take } : w));
    }
    if (changed.size === takenOf.size) break;
  }
  return out;
}
