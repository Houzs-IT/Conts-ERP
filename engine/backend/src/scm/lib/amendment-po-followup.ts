import type { Context } from 'hono';
import { isServiceLine } from '../shared/service-sku';
import { activeCompanyId, stampCompany } from './companyScope';
import { catalogCategoriesByCode } from './validate-item-codes';
import { readMfgProductBindings } from './supplier-bindings';

type Sb = any;

export type PoFollowUpResult = {
  followUps: Array<{ poId: string; poNumber: string; amendmentId: string; amendmentNo: string }>;
  warnings: string[];
};

export type SoAmendLine = {
  sales_order_item_id: string | null;
  change_type: string;
  new_item_code: string | null;
  new_variants: unknown;
  new_qty: number | null;
  new_unit_price_sen: number | null;
};

export const poRelevant = (l: SoAmendLine): boolean => {
  const t = String(l.change_type ?? '').toUpperCase();
  if (t === 'ADD' || t === 'REMOVE' || t === 'QTY') return true;
  if (t === 'SPEC') return l.new_item_code != null || l.new_variants != null;
  return false;
};

export type SoLineIdentity = { item_code?: string | null; item_group?: string | null };

export const serviceOnlyChange = (
  l: SoAmendLine,
  identityOf: (soItemId: string) => SoLineIdentity | undefined,
  categoryOf: (itemCode: string) => string | null,
): boolean => {
  const base = l.sales_order_item_id ? identityOf(l.sales_order_item_id) : undefined;
  const before = base
    ? isServiceLine({ itemGroup: base.item_group ?? null, itemCode: base.item_code ?? null })
    : null;
  const after = l.new_item_code != null
    ? isServiceLine({ itemCode: l.new_item_code, category: categoryOf(l.new_item_code) })
    : null;
  if (before == null && after == null) return false;
  if (before == null) return after === true;
  if (after == null) return before;
  return before && after;
};

export async function raisePoFollowUps(
  sb: Sb,
  c: Context<any>,
  args: {
    soAmendmentId: string;
    soAmendmentNo: string;
    soDocNo: string;
    reason: string | null;
    requesterStaffId: string;
  },
): Promise<PoFollowUpResult> {
  const none: PoFollowUpResult = { followUps: [], warnings: [] };

  const { data: lineRows, error: lineErr } = await sb.from('so_amendment_lines')
    .select('sales_order_item_id, change_type, new_item_code, new_variants, new_qty, new_unit_price_sen')
    .eq('amendment_id', args.soAmendmentId);
  if (lineErr) throw new Error(`raisePoFollowUps: amendment lines load failed: ${lineErr.message}`);
  const changedLines = ((lineRows ?? []) as SoAmendLine[]).filter(poRelevant);
  if (changedLines.length === 0) return none;

  const { data: snapRow, error: snapErr } = await sb.from('so_revisions')
    .select('snapshot')
    .eq('amendment_id', args.soAmendmentId)
    .order('revision', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (snapErr) throw new Error(`raisePoFollowUps: snapshot load failed: ${snapErr.message}`);
  const snap = (snapRow as { snapshot?: { lines?: Array<{ id?: string }>; poLinks?: Record<string, string[]> } } | null)?.snapshot ?? null;
  const prevLineIds = new Set(((snap?.lines ?? []) as Array<{ id?: string }>)
    .map((r) => String(r.id ?? '')).filter((x) => x.length > 0));
  const poLinks = (snap?.poLinks ?? {}) as Record<string, string[]>;

  /* CANCELLED IS REMOVED. `removed = prevLineIds \ currentIdSet` is what
     orphans the PO line a since-deleted SO line was bound to, and it is the
     only warning the supplier side ever gets. A retained cancelled row would
     stay in currentIdSet forever, so the customer's cancellation would never
     reach the supplier and the factory would keep building the item. The hard
     delete gives this for free today; the filter is what keeps it true once a
     removal becomes a soft cancel. Filtered in JS rather than SQL so a NULL —
     which the column default forbids but a partial row shape does not — reads
     as LIVE, never as removed. */
  const { data: soItemRows, error: soItemErr } = await sb.from('mfg_sales_order_items')
    .select('id, cancelled, item_code, item_group').eq('doc_no', args.soDocNo);
  if (soItemErr) throw new Error(`raisePoFollowUps: SO items load failed: ${soItemErr.message}`);
  const soItemRowsTyped = (soItemRows ?? []) as Array<{ id: string; cancelled?: boolean | null } & SoLineIdentity>;
  const soItemIds = soItemRowsTyped.filter((r) => r.cancelled !== true).map((r) => r.id);
  const currentIdSet = new Set(soItemIds);

  const identityById = new Map<string, SoLineIdentity>();
  for (const r of ((snap?.lines ?? []) as Array<{ id?: string } & SoLineIdentity>)) {
    if (r.id) identityById.set(String(r.id), { item_code: r.item_code, item_group: r.item_group });
  }
  for (const r of soItemRowsTyped) identityById.set(r.id, { item_code: r.item_code, item_group: r.item_group });
  const categoryByCode = await catalogCategoriesByCode(sb, changedLines.map((l) => l.new_item_code), activeCompanyId(c));
  if (!categoryByCode) throw new Error('raisePoFollowUps: catalogue categories load failed');
  const soLines = changedLines.filter((l) => !serviceOnlyChange(
    l, (id) => identityById.get(id), (code) => categoryByCode.get(code.trim()) ?? null,
  ));
  if (soLines.length === 0) return none;

  type PoItem = {
    id: string; purchase_order_id: string | null; so_item_id: string | null;
    item_code: string | null; material_name: string | null;
    qty: number | null; unit_price_sen: number | null; delivery_date: string | null;
    variants: unknown; item_group: string | null; description2: string | null;
  };
  const PO_ITEM_COLS =
    'id, purchase_order_id, so_item_id, item_code, material_name, ' +
    'qty, unit_price_sen, delivery_date, variants, item_group, description2';
  let livePoItems: PoItem[] = [];
  if (soItemIds.length > 0) {
    const { data: poItemRows, error: poItemErr } = await sb.from('purchase_order_items')
      .select(PO_ITEM_COLS)
      .in('so_item_id', soItemIds);
    if (poItemErr) throw new Error(`raisePoFollowUps: PO items load failed: ${poItemErr.message}`);
    livePoItems = (poItemRows ?? []) as PoItem[];
  }

  const removedSoItemIds = [...prevLineIds].filter((id) => !currentIdSet.has(id));
  const orphanPoItemIds = [...new Set(removedSoItemIds.flatMap((id) => poLinks[id] ?? []))];
  let orphanItems: PoItem[] = [];
  if (orphanPoItemIds.length > 0) {
    const { data: oRows, error: oErr } = await sb.from('purchase_order_items')
      .select(PO_ITEM_COLS)
      .in('id', orphanPoItemIds);
    if (oErr) throw new Error(`raisePoFollowUps: orphan PO lines load failed: ${oErr.message}`);
    orphanItems = (oRows ?? []) as PoItem[];
  }

  const changedSoItemIds = new Set(soLines
    .map((l) => l.sales_order_item_id).filter((x): x is string => Boolean(x)));
  const linkedSoItemIds = new Set(livePoItems
    .map((r) => r.so_item_id).filter((x): x is string => Boolean(x)));

  const boundPoIds = [...new Set([
    ...livePoItems.map((r) => r.purchase_order_id),
    ...orphanItems.map((r) => r.purchase_order_id),
  ].filter((x): x is string => Boolean(x)))];
  const orphanIdsForChanged = new Set(removedSoItemIds
    .filter((id) => changedSoItemIds.has(id)).flatMap((id) => poLinks[id] ?? []));
  const touchedPoIds = new Set<string>();
  for (const r of livePoItems) {
    if (r.purchase_order_id && r.so_item_id && changedSoItemIds.has(r.so_item_id)) touchedPoIds.add(r.purchase_order_id);
  }
  for (const r of orphanItems) {
    if (r.purchase_order_id && orphanIdsForChanged.has(r.id)) touchedPoIds.add(r.purchase_order_id);
  }

  if (boundPoIds.length === 0) {
    return { followUps: [], warnings: ['No purchase order is bound to this Sales Order yet, so there is nothing to revise on the purchasing side.'] };
  }
  const { data: poHeaderRows, error: poHeadErr } = await sb.from('purchase_orders')
    .select('id, po_number, status, supplier_id')
    .in('id', boundPoIds);
  if (poHeadErr) throw new Error(`raisePoFollowUps: PO headers load failed: ${poHeadErr.message}`);
  const boundPos = ((poHeaderRows ?? []) as Array<{ id: string; po_number: string; status: string; supplier_id: string | null }>)
    .filter((p) => String(p.status).toUpperCase() !== 'CANCELLED');
  if (boundPos.length === 0) {
    return { followUps: [], warnings: ['Every purchase order bound to this Sales Order is cancelled — raise a fresh PO for the revised lines.'] };
  }

  const warnings: string[] = [];
  const followUps: PoFollowUpResult['followUps'] = [];

  const isAdd = (l: SoAmendLine) => String(l.change_type).toUpperCase() === 'ADD';
  const isHomeless = (l: SoAmendLine) =>
    isAdd(l) || !(l.sales_order_item_id && linkedSoItemIds.has(l.sales_order_item_id));
  const codeOf = (l: SoAmendLine): string =>
    (l.new_item_code
      ?? (l.sales_order_item_id ? identityById.get(l.sales_order_item_id)?.item_code : null)
      ?? '').trim();
  const homelessLines = soLines.filter(isHomeless);
  const supplierByCode = new Map<string, string>();
  const homelessCodes = [...new Set(homelessLines.map(codeOf).filter((code) => code.length > 0))];
  if (homelessCodes.length > 0) {
    const { data: bRows, error: bErr } = await readMfgProductBindings<{ item_code: string; supplier_id: string }>(
      sb, { codes: homelessCodes, companyId: activeCompanyId(c), select: 'item_code, supplier_id, is_main_supplier' });
    if (bErr) throw new Error(`raisePoFollowUps: added-line supplier binding load failed: ${bErr.message}`);
    for (const b of bRows) if (!supplierByCode.has(b.item_code)) supplierByCode.set(b.item_code, b.supplier_id);
  }

  const addSupplierIds = new Set(soLines.filter(isAdd)
    .map((l) => supplierByCode.get(codeOf(l))).filter((x): x is string => Boolean(x)));
  const supplierMatchedPoIds = new Set(boundPos
    .filter((p) => p.supplier_id && addSupplierIds.has(p.supplier_id)).map((p) => p.id));

  for (const l of soLines.filter(isAdd)) {
    const code = codeOf(l);
    const supplierId = supplierByCode.get(code);
    if (!supplierId) {
      warnings.push(`${code || 'A new line'} has no main supplier set, so it cannot join a purchase order — set its supplier, then raise a PO for it.`);
    } else if (!boundPos.some((p) => p.supplier_id === supplierId)) {
      warnings.push(`${code} is from a supplier with no open purchase order on this Sales Order — raise a separate PO for it.`);
    }
  }
  for (const hl of homelessLines.filter((l) => !isAdd(l))) {
    const code = codeOf(hl);
    if (code && supplierByCode.get(code)) {
      warnings.push(`${code} is not on an open purchase order, so its change could not be forwarded — raise a purchase order for it if needed.`);
    }
  }

  const candidateIdSet = new Set<string>([...touchedPoIds, ...supplierMatchedPoIds]);
  const livePos = boundPos.filter((p) => candidateIdSet.has(p.id));
  if (livePos.length === 0) {
    return { followUps: [], warnings };
  }

  const poItemsByPo = new Map<string, PoItem[]>();
  for (const pi of [...livePoItems, ...orphanItems]) {
    if (!pi.purchase_order_id) continue;
    const arr = poItemsByPo.get(pi.purchase_order_id) ?? [];
    arr.push(pi);
    poItemsByPo.set(pi.purchase_order_id, arr);
  }

  const beforeSnapshot = (item: PoItem) => ({
    preview: true as const,
    source_so_amendment_no: args.soAmendmentNo,
    item_code: item.item_code,
    material_name: item.material_name,
    qty: item.qty,
    unit_price_sen: item.unit_price_sen,
    delivery_date: item.delivery_date,
    variants: item.variants,
    item_group: item.item_group,
    description2: item.description2,
  });

  for (const po of livePos) {
    const { data: priorRows, error: priorErr } = await sb.from('po_amendments')
      .select('id, status, source_so_amendment_id, source_so_amendment_no')
      .eq('po_id', po.id);
    if (priorErr) throw new Error(`raisePoFollowUps: prior amendments load failed: ${priorErr.message}`);
    const prior = (priorRows ?? []) as Array<{ id: string; status: string; source_so_amendment_id: string | null; source_so_amendment_no: string | null }>;
    const open = prior.find((a) => a.status === 'REQUESTED');
    if (open) {
      if (open.source_so_amendment_id) {
        warnings.push(`${po.po_number} already has follow-up ${open.source_so_amendment_no ?? ''} awaiting confirmation — confirming it will pick up this amendment's changes too.`.replace('  ', ' '));
      } else {
        warnings.push(`${po.po_number} has a manual PO amendment still open — resolve it, then raise the PO revision for this change by hand.`);
      }
      continue;
    }

    const amendmentNo = `${po.po_number}/A${prior.length + 1}`;

    const { data: created, error: insErr } = await sb.from('po_amendments').insert({
      po_id:        po.id,
      po_number:    po.po_number,
      amendment_no: amendmentNo,
      status:       'REQUESTED',
      reason:       `Auto-raised from VO ${args.soAmendmentNo}${args.reason ? ` — ${args.reason}` : ''}. Confirming applies the revised Sales Order to this PO.`,
      requested_by: args.requesterStaffId,
      company_id:   activeCompanyId(c),
      source_so_amendment_id: args.soAmendmentId,
      source_so_amendment_no: args.soAmendmentNo,
    }).select('id').single();
    if (insErr) {
      if (/uq_po_amendment_open|duplicate key/i.test(insErr.message)) {
        warnings.push(`${po.po_number} already has an open amendment — it will carry this change when confirmed.`);
        continue;
      }
      throw new Error(`raisePoFollowUps: insert failed for ${po.po_number}: ${insErr.message}`);
    }
    const amendmentId = (created as { id: string }).id;

    const itemsHere = poItemsByPo.get(po.id) ?? [];
    const bySoItemId = new Map(itemsHere.filter((i) => i.so_item_id).map((i) => [i.so_item_id as string, i]));
    const previewRows: Array<Record<string, unknown>> = [];
    for (const l of soLines) {
      const t = String(l.change_type).toUpperCase();
      if (t === 'ADD') {
        const addSupplier = supplierByCode.get((l.new_item_code ?? '').trim());
        if (addSupplier && po.supplier_id === addSupplier) {
          previewRows.push({
            amendment_id: amendmentId,
            purchase_order_item_id: null,
            change_type: 'ADD',
            new_item_code: l.new_item_code,
            new_variants: l.new_variants ?? null,
            new_qty: l.new_qty,
            old_snapshot: { preview: true, source_so_amendment_no: args.soAmendmentNo },
          });
        }
        continue;
      }
      if (t === 'REMOVE') {
        const linkIds = l.sales_order_item_id ? (poLinks[l.sales_order_item_id] ?? []) : [];
        for (const poItemId of linkIds) {
          const item = itemsHere.find((i) => i.id === poItemId);
          if (!item) continue;
          previewRows.push({
            amendment_id: amendmentId,
            purchase_order_item_id: poItemId,
            change_type: 'REMOVE',
            old_snapshot: beforeSnapshot(item),
          });
        }
        continue;
      }
      const item = l.sales_order_item_id ? bySoItemId.get(l.sales_order_item_id) : undefined;
      if (!item) continue;
      previewRows.push({
        amendment_id: amendmentId,
        purchase_order_item_id: item.id,
        change_type: t === 'QTY' ? 'QTY' : 'SPEC',
        new_item_code: l.new_item_code,
        new_variants: l.new_variants ?? null,
        new_qty: t === 'QTY' ? l.new_qty : null,
        old_snapshot: beforeSnapshot(item),
      });
    }
    if (previewRows.length > 0) {
      const { error: pErr } = await sb.from('po_amendment_lines').insert(stampCompany(previewRows, c));
      if (pErr) throw new Error(`raisePoFollowUps: preview lines insert failed for ${po.po_number}: ${pErr.message}`);
    }

    followUps.push({ poId: po.id, poNumber: po.po_number, amendmentId, amendmentNo });
  }

  return { followUps, warnings };
}
