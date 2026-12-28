import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import { activeCompanyId, scopeToCompany } from './companyScope';
import { doNosBySalesOrder, type DeliveryOrderNoRow } from './so-delivery-order-nos';
import { deriveListFirstItemBranding, type ListBrandingLine } from './so-list-first-item-branding';
import { soDownstreamRefs, NO_SO_DOWNSTREAM_REFS } from './downstream-doc-refs';
import { SO_FINANCE_KEYS } from './finance-keys';
import { approvalCodesByOrder } from './so-list-approval-codes';
import { attachLineCategories } from './so-readiness-category';
import { canViewScmFinance } from './houzs-perms';
import { chunkIn } from './paginate-all';
import { measureStep, type StepTimer } from './step-timer';
import { migratedSoListGate } from './migrated-so-readonly';
import { pgrestIn } from './pgrest-in-list';
import { readinessLinesByDoc } from './so-line-effective-stock';
import { soConvertedPoNumbers } from './so-converted-po';
import { soDocNosWithDownstream } from './downstream-lock';
import { summariseReadiness } from './so-readiness';
import { todayMyt } from './my-time';
import { unionSoLineChips } from './source-po-trace';
import { warehouseLabel } from './warehouse-label';
import { soDeliverableRemaining, computeSoLifecycle, soCurrentDocNo, soLineShippedSources } from '../routes/delivery-orders-mfg';
import { derivePlanningState } from '../routes/delivery-planning';

export type SoListRow = { doc_no?: string } & Record<string, unknown>;
export type SoDeliverableMap = Awaited<ReturnType<typeof soDeliverableRemaining>>;

export async function buildSoListRows(
  sb: Variables['supabase'],
  c: Context<{ Bindings: Env; Variables: Variables }>,
  rows: SoListRow[],
  stepTimer?: StepTimer,
): Promise<SoDeliverableMap | null> {
  const timed = <T>(step: string, pending: PromiseLike<T>): Promise<T> => measureStep(stepTimer, step, pending);
  let deliverable: SoDeliverableMap | null = null;
  const docNos = rows.map((r) => r.doc_no).filter((x): x is string => !!x);
  if (docNos.length > 0) {
    const payRowsProm = timed('payments', (async () =>
      (await chunkIn(docNos, (batch, from, to) => sb.from('mfg_sales_order_payments')
        .select('so_doc_no, method, online_type, approval_code, paid_at, created_at').in('so_doc_no', batch).order('so_doc_no').range(from, to))).data)());
    const downstreamProm = timed('downstream', Promise.all([
      chunkIn(docNos, (batch, from, to) => sb.from('delivery_orders').select('id, so_doc_no, do_number, do_date, created_at').in('so_doc_no', batch).neq('status', 'CANCELLED').order('so_doc_no').range(from, to)),
      chunkIn(docNos, (batch, from, to) => sb.from('sales_invoices').select('id, so_doc_no, invoice_number').in('so_doc_no', batch).neq('status', 'CANCELLED').order('so_doc_no').range(from, to)),
    ]));
    const deliverableProm = timed('deliverable', soDeliverableRemaining(sb, docNos, { stepTimer, readLinkedBySoNumber: true }));
    const lifecycleProm = timed('lifecycle', Promise.all([
      computeSoLifecycle(sb, docNos),
      soCurrentDocNo(sb, docNos),
    ]));
    const whRowsProm = timed('warehouses', (async () =>
      (await sb.from('warehouses').select('id, code, name')).data ?? [])());
    const baseRowsProm = timed('base-rows', (async () =>
      (await chunkIn(docNos, (batch, from, to) => sb.from('mfg_sales_orders')
        .select('doc_no, delivery_state, amended_delivery_date, linked_ac_docno, project_id').in('doc_no', batch).order('doc_no').range(from, to))).data)());
    const projectByDoc = timed('projects', (async (): Promise<Map<string, { code: string; name: string | null }>> => {
      const links = (await baseRowsProm) as Array<{ doc_no: string; project_id: number | null }>;
      const ids = [...new Set(links.map((b) => b.project_id).filter((id): id is number => id != null))];
      const res = await chunkIn<{ id: number; code: string | null; name: string | null }, number>(ids, (batch, from, to) =>
        sb.schema('public').from('projects').select('id, code, name').in('id', batch).order('id').range(from, to));
      if (res.error) throw new Error(`project codes read failed: ${res.error.message}`);
      const byId = new Map(res.data.map(({ id, code, name }) => [Number(id), { code: code ?? '', name }]));
      const byDoc = new Map<string, { code: string; name: string | null }>();
      for (const { doc_no, project_id } of links) {
        const project = project_id == null ? undefined : byId.get(Number(project_id));
        if (project?.code) byDoc.set(doc_no, project);
      }
      return byDoc;
    })());
    const convertedPoProm = timed('converted-po', soConvertedPoNumbers(sb, docNos, activeCompanyId(c) ?? null, stepTimer, true));

    const { data: itemRows } = await timed('items', chunkIn<{ id: string; doc_no: string; item_group: string | null; stock_status: string | null; cancelled: boolean; branding: string | null; item_code: string | null; warehouse_id: string | null; created_at: string; qty: number | null; allocated_batch_no: string | null }>(docNos, (batch, from, to) => sb
      .from('mfg_sales_order_items')
      .select('id, doc_no, item_group, stock_status, cancelled, branding, item_code, warehouse_id, created_at, qty, allocated_batch_no')
      .in('doc_no', batch)
      .eq('cancelled', false)
      .order('doc_no')
      .order('line_no', { ascending: true, nullsFirst: false })
      .order('created_at', { ascending: true })
      .range(from, to)));
    const shippedTraceProm = timed('shipped-trace', soLineShippedSources(sb, itemRows.map((it) => it.id), { orderDocNos: docNos }));
    const agg = new Map<string, Map<string, { total: number; ready: number }>>();
    const cats = new Map<string, Set<string>>();
    const firstWarehouseByDoc = new Map<string, string>();
    const allCodes = new Set<string>();
    const normCategory = (raw: string): string => {
      const g = (raw ?? '').trim().toUpperCase();
      if (g.includes('BEDFRAME')) return 'BEDFRAME';
      if (g.includes('SOFA'))     return 'SOFA';
      if (g.includes('MATTRESS')) return 'MATTRESS';
      if (g.includes('ACCESSOR')) return 'ACCESSORY';
      if (g.includes('SERVICE')) return 'SERVICE';
      return 'OTHERS';
    };
    for (const it of itemRows as unknown as Array<{ doc_no: string; item_group: string; stock_status: string; cancelled: boolean; branding: string | null; item_code: string | null; warehouse_id: string | null; created_at: string | null }>) {
      let perGroup = agg.get(it.doc_no);
      if (!perGroup) { perGroup = new Map(); agg.set(it.doc_no, perGroup); }
      const g = (it.item_group ?? '').trim().toUpperCase() || 'OTHERS';
      let cell = perGroup.get(g);
      if (!cell) { cell = { total: 0, ready: 0 }; perGroup.set(g, cell); }
      cell.total += 1;
      if (it.stock_status === 'READY') cell.ready += 1;

      let catSet = cats.get(it.doc_no);
      if (!catSet) { catSet = new Set(); cats.set(it.doc_no, catSet); }
      catSet.add(normCategory(it.item_group));
      if (it.item_code) allCodes.add(it.item_code);
      if (it.warehouse_id && !firstWarehouseByDoc.has(it.doc_no)) {
        firstWarehouseByDoc.set(it.doc_no, it.warehouse_id);
      }
    }

    const productCategory = new Map<string, string>();
    const productBranding = new Map<string, string>();
    const codeList = [...allCodes];
    for (let i = 0; i < codeList.length; i += 300) {
      const chunk = codeList.slice(i, i + 300);
      if (chunk.length === 0) continue;
      const { data: prodRows } = await timed('products', scopeToCompany(
        pgrestIn(sb
          .from('mfg_products')
          .select('code, category, branding'), 'code', chunk),
        c,
      ));
      for (const p of (prodRows ?? []) as Array<{ code: string; category: string | null; branding: string | null }>) {
        if (p.category) productCategory.set(p.code, normCategory(p.category));
        if (p.branding && p.branding.trim()) productBranding.set(p.code, p.branding);
      }
    }
    const firstItemBrandingByDoc = deriveListFirstItemBranding(
      itemRows as unknown as ListBrandingLine[],
      productCategory,
      productBranding,
    );

    const paymentMethods = new Map<string, Set<string>>();
    let approvalCodes = new Map<string, string>();
    {
      const payRows = await payRowsProm;
      approvalCodes = approvalCodesByOrder((payRows ?? []) as unknown as Array<{ so_doc_no: string; approval_code: string | null; paid_at: string | null; created_at: string | null }>);
      for (const p of payRows as unknown as Array<{ so_doc_no: string; method: string | null; online_type: string | null }>) {
        const m = (p.method ?? '').trim().toLowerCase();
        let label: string;
        if (m === 'cash') label = 'Cash';
        else if (m === 'merchant') label = 'Card';
        else if (m === 'transfer') label = (p.online_type && p.online_type.trim()) ? p.online_type.trim() : 'Transfer';
        else if (m === 'installment') label = 'Installment';
        else continue;
        let set = paymentMethods.get(p.so_doc_no);
        if (!set) { set = new Set(); paymentMethods.set(p.so_doc_no, set); }
        set.add(label);
      }
    }

    const [doRowsRes, siRowsRes] = await downstreamProm;
    const doNosBySo = doNosBySalesOrder(doRowsRes.data as unknown as DeliveryOrderNoRow[]);
    const downRefsBySo = soDownstreamRefs(doRowsRes.data as unknown as DeliveryOrderNoRow[], siRowsRes.data);
    const downstreamDocNos = soDocNosWithDownstream(doRowsRes.data, siRowsRes.data);

    const readinessByDoc = new Map<string, ReturnType<typeof summariseReadiness>>();
    const linesByDoc = readinessLinesByDoc(itemRows, null, null, null);
    attachLineCategories(linesByDoc.values(), productCategory);
    for (const [docNo, ls] of linesByDoc) readinessByDoc.set(docNo, summariseReadiness(ls));

    const hasUndelivered = new Set<string>();
    const deliveredTotal = new Map<string, number>();
    const remainingTotal = new Map<string, number>();
    const fullyShippedItemIds = new Set<string>();
    {
      const deliverableMap = await deliverableProm;
      deliverable = deliverableMap;
      for (const [itemId, line] of deliverableMap.entries()) {
        if (line.remaining > 0) hasUndelivered.add(line.docNo);
        else if (line.delivered > 0) fullyShippedItemIds.add(itemId);
        deliveredTotal.set(line.docNo, (deliveredTotal.get(line.docNo) ?? 0) + line.delivered);
        remainingTotal.set(line.docNo, (remainingTotal.get(line.docNo) ?? 0) + line.remaining);
      }
    }

    const [lifecycleByDoc, currentByDoc] = await lifecycleProm;

    const whName = new Map<string, string>();
    {
      const whRows = await whRowsProm;
      for (const w of (whRows ?? []) as Array<{ id: string; code: string | null; name: string | null }>) {
        const label = warehouseLabel(w);
        if (label) whName.set(w.id, label);
      }
    }

    const overrideByDoc = new Map<string, string | null>();
    const amendedDDByDoc = new Map<string, string | null>();
    {
      const baseRows = await baseRowsProm;
      for (const b of baseRows as unknown as Array<{ doc_no: string | null; delivery_state?: string | null; deliveryState?: string | null; amended_delivery_date?: string | null; amendedDeliveryDate?: string | null }>) {
        if (!b.doc_no) continue;
        overrideByDoc.set(b.doc_no, b.deliveryState ?? b.delivery_state ?? null);
        amendedDDByDoc.set(b.doc_no, b.amendedDeliveryDate ?? b.amended_delivery_date ?? null);
      }
    }
    const planningToday = todayMyt();

    const [convertedPoByDoc, migratedGate] = await Promise.all([convertedPoProm, timed('migrated-gate', migratedSoListGate(c, await baseRowsProm))]);

    const sourceUnionByDoc = await (async () => {
      try {
        const pageItems = itemRows as unknown as Array<{ id: string; doc_no: string }>;
        const shippedByItem = await shippedTraceProm;
        return unionSoLineChips(
          pageItems.map((it) => ({ id: it.id, docNo: it.doc_no })),
          shippedByItem,
          new Map(),
          fullyShippedItemIds,
        );
      } catch {
        return new Map<string, { pos: string[]; adj: boolean }>();
      }
    })();
    const projectsByDoc = await projectByDoc;
    stepTimer?.lap('reads');

    for (const r of rows) {
      const docNo = r.doc_no ?? '';
      const project = projectsByDoc.get(docNo);
      (r as Record<string, unknown>).project_code = project?.code ?? null;
      (r as Record<string, unknown>).project_name = project?.name ?? null;
      const perGroup = agg.get(docNo);
      (r as Record<string, unknown>).item_categories = [...(cats.get(docNo) ?? [])].sort();
      (r as Record<string, unknown>).converted_po_nos = convertedPoByDoc.get(docNo) ?? [];
      (r as Record<string, unknown>).source_po_union = sourceUnionByDoc.get(docNo)?.pos ?? [];
      (r as Record<string, unknown>).source_po_adj = sourceUnionByDoc.get(docNo)?.adj ?? false;
      (r as Record<string, unknown>).has_children = downstreamDocNos.has(docNo);
      const dDelivered = deliveredTotal.get(docNo) ?? 0;
      const dRemaining = remainingTotal.get(docNo) ?? 0;
      (r as Record<string, unknown>).delivery_state =
        dDelivered <= 0 ? 'none' : dRemaining > 0 ? 'partial' : 'full';
      (r as Record<string, unknown>).shipped_qty = dDelivered;
      (r as Record<string, unknown>).deliverable_qty = dDelivered + dRemaining;
      (r as Record<string, unknown>).lifecycle_state = lifecycleByDoc.get(docNo) ?? 'none';
      (r as Record<string, unknown>).current_doc_no = currentByDoc.get(docNo) ?? (docNo || null);
      (r as Record<string, unknown>).do_nos = doNosBySo.get(docNo) ?? [];
      Object.assign(r as Record<string, unknown>, downRefsBySo.get(docNo) ?? NO_SO_DOWNSTREAM_REFS, migratedGate(docNo));
      (r as Record<string, unknown>).has_undelivered = hasUndelivered.has(docNo);
      const readiness = readinessByDoc.get(docNo);
      (r as Record<string, unknown>).stock_remark = readiness?.stockRemark ?? '';
      (r as Record<string, unknown>).is_main_ready = readiness?.isMainReady ?? false;
      const primaryWh = firstWarehouseByDoc.get(docNo) ?? null;
      (r as Record<string, unknown>).warehouse_name = primaryWh ? (whName.get(primaryWh) ?? null) : null;
      const effectiveDD = (amendedDDByDoc.get(docNo) ?? null) ?? ((r as Record<string, unknown>).customer_delivery_date as string | null ?? null);
      (r as Record<string, unknown>).planning_state = derivePlanningState({
        storedOverride: overrideByDoc.get(docNo) ?? null,
        status: (r as Record<string, unknown>).status as string | null,
        readiness: { isShipReady: readiness?.isShipReady ?? false },
        delivered: dDelivered,
        remaining: dRemaining,
        effectiveDD,
        today: planningToday,
      });
      const firstItem = firstItemBrandingByDoc.get(docNo);
      (r as Record<string, unknown>).first_item_category = firstItem?.category ?? null;
      (r as Record<string, unknown>).first_item_branding = firstItem?.branding ?? null;
      const pm = paymentMethods.get(docNo);
      (r as Record<string, unknown>).payment_methods_summary = pm ? [...pm].sort().join(' + ') : '';
      (r as Record<string, unknown>).approval_codes_summary = approvalCodes.get(docNo) ?? '';
      if (!perGroup) {
        (r as Record<string, unknown>).ready_categories = [];
        (r as Record<string, unknown>).is_fully_ready = false;
        continue;
      }
      const ready: string[] = [];
      let allReady = true;
      for (const [grp, cell] of perGroup) {
        if (cell.total > 0 && cell.ready === cell.total) ready.push(grp);
        else allReady = false;
      }
      (r as Record<string, unknown>).ready_categories = ready;
      (r as Record<string, unknown>).is_fully_ready = allReady && perGroup.size > 0;
    }
  }

  /* Finance gate — strip cost / margin / per-category subtotals + deposit from
     every row unless the caller is a finance-viewer. The KPI aggregates above
     read local_total / balance / paid only, so they are unaffected. */
  if (!canViewScmFinance(c)) {
    for (const r of rows) {
      for (const k of SO_FINANCE_KEYS) delete (r as Record<string, unknown>)[k];
    }
  }
  stepTimer?.lap('assemble');
  return deliverable;
}
