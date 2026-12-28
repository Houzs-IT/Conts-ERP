export type ExpectedBatch = {
  poNumber: string | null;
  eta: string | null;
  multiPo?: boolean;
};

import { chunkIn } from './paginate-all';

const DEAD_PO_STATUSES = new Set(['CANCELLED', 'DRAFT']);

export async function resolveExpectedBatchBySoItem(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  soItemIds: Array<string | null | undefined>,
  opts: { onMultiPo: 'latest' | 'block' },
): Promise<Map<string, ExpectedBatch>> {
  const onMultiPo = opts.onMultiPo;
  const out = new Map<string, ExpectedBatch>();
  const ids = [...new Set(soItemIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return out;

  try {
    type LinkRow = { so_item_id: string | null; purchase_order_id: string | null; created_at: string | null };
    const { data: links, error: poiErr } = await chunkIn<LinkRow>(ids, (batch, from, to) => sb
      .from('purchase_order_items')
      .select('so_item_id, purchase_order_id, created_at')
      .in('so_item_id', batch)
      .not('purchase_order_id', 'is', null)
      .order('id')
      .range(from, to));
    if (poiErr) return out;
    if (links.length === 0) return out;

    const poIds = [...new Set(links.map((r) => r.purchase_order_id).filter((x): x is string => !!x))];
    type PoRow = {
      id: string; po_number: string | null; status: string | null; expected_at: string | null;
      supplier_delivery_date_2: string | null; supplier_delivery_date_3: string | null; supplier_delivery_date_4: string | null;
    };
    const { data: poRows, error: poErr } = await chunkIn<PoRow>(poIds, (batch, from, to) => sb
      .from('purchase_orders')
      .select('id, po_number, status, expected_at, supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4')
      .in('id', batch)
      .order('id')
      .range(from, to));
    if (poErr) return out;
    const poById = new Map<string, PoRow>();
    for (const p of poRows) {
      if (DEAD_PO_STATUSES.has((p.status ?? '').toUpperCase())) continue;
      poById.set(p.id, p);
    }

    const effectiveEta = (p: PoRow): string | null => {
      const cands = [p.expected_at, p.supplier_delivery_date_2, p.supplier_delivery_date_3, p.supplier_delivery_date_4]
        .filter((d): d is string => !!d)
        .sort();
      return cands.length > 0 ? cands[cands.length - 1]! : null;
    };

    const livePosByLine = new Map<string, Set<string>>();
    const bestLinkByLine = new Map<string, { poId: string; createdAt: string }>();
    for (const l of links) {
      if (!l.so_item_id || !l.purchase_order_id) continue;
      if (!poById.has(l.purchase_order_id)) continue;
      const set = livePosByLine.get(l.so_item_id) ?? new Set<string>();
      set.add(l.purchase_order_id);
      livePosByLine.set(l.so_item_id, set);
      const cur = bestLinkByLine.get(l.so_item_id);
      const createdAt = l.created_at ?? '';
      if (!cur || createdAt > cur.createdAt) {
        bestLinkByLine.set(l.so_item_id, { poId: l.purchase_order_id, createdAt });
      }
    }
    for (const [soItemId, link] of bestLinkByLine) {
      const livePos = livePosByLine.get(soItemId) ?? new Set<string>();
      if (livePos.size > 1 && onMultiPo === 'block') {
        out.set(soItemId, { poNumber: null, eta: null, multiPo: true });
        continue;
      }
      const po = poById.get(link.poId);
      if (po?.po_number) out.set(soItemId, { poNumber: po.po_number, eta: effectiveEta(po) });
    }
  } catch {
    return out;
  }
  return out;
}

export async function buildDropshipOffenders(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  offenders: Array<{ itemCode: string; soItemId: string | null }>,
): Promise<Array<{ itemCode: string; soItemId: string | null; poNumber: string | null; eta: string | null; multiPo?: boolean }>> {
  const expected = await resolveExpectedBatchBySoItem(
    sb, offenders.map((o) => o.soItemId), { onMultiPo: 'block' });
  return offenders.map((o) => {
    const eb = o.soItemId ? expected.get(o.soItemId) : undefined;
    return {
      itemCode: o.itemCode,
      soItemId: o.soItemId,
      poNumber: eb?.poNumber ?? null,
      eta: eb?.eta ?? null,
      ...(eb?.multiPo ? { multiPo: true } : {}),
    };
  });
}
