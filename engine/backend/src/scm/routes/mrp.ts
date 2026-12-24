import { claimShortfall, openDemandOf } from '../lib/renovation-production';
import { Hono } from 'hono';
import { computeVariantKey, buildVariantSummary, isServiceLine, splitSofaCode, effectiveDelivery, effectiveSoDelivery, type VariantAttrs } from '../shared';
import { supabaseAuth } from '../middleware/auth';
import { soDeliverableRemaining } from './delivery-orders-mfg';
import { deliveredAndReturnedBySoNumber } from '../lib/do-unlinked-coverage';
import { activeCompanyId } from '../lib/companyScope';
import { recordSoAudit } from '../lib/so-audit';
import { enrichLinesWithFabricSupplierCode } from '../lib/fabric-supplier-code';
import { resolveLineWarehouseId, type SoWarehouseMasters } from '../lib/so-warehouse';
import {
  loadLeadTimeBase,
  loadSupplierCategoryOverrides,
  resolveLeadDays,
  subtractCalendarDays,
  LEAD_TIME_SELECT,
  LEAD_OVERRIDE_SELECT,
  NO_BUFFERS,
  type LeadBuffers,
} from '../lib/lead-time';
import { loadLeadBuffers } from '../../services/agents/procurement-learning';
import {
  applyCommittedSupply,
  type PoSupplyEntry,
} from '../lib/ship-commitment';
import { collectBatchClaims, openBucketStock, drawBucketStock } from '../lib/batch-claimed-stock';
import { WH_NONE, composite, loadCommittedShipments } from '../lib/committed-shipments';
import { PAGE, paginateAll, paginateAhead, chunkIn, readIdRangesInParallel } from '../lib/paginate-all';
import { pgrestInList } from '../lib/pgrest-in-list';
import { categoryGroupOf, siteGroupOf } from '../shared/renovation-catalog';
import { readMfgProductBindings } from '../lib/supplier-bindings';
import { mapBounded, eager } from '../lib/concurrency';
import { createStepTimer, measureStep, serverTimingHeader, type StepTimer } from '../lib/step-timer';
import type { Env, Variables } from '../env';
import { SO_TERMINAL_STATES } from '../shared/so-terminal-states';
import { isDefaultMrpView, readMrpSnapshot, refreshMrpSnapshot } from '../lib/mrp-snapshot';
import { allocSourceOf, allocSourceCoveringPo, type AllocSource } from '../shared/mrp-alloc-source';
import { isHardBoundLine, HARD_BOUND_COMPANY_ID } from '../lib/so-stock-allocation';
import { isUnitBoundCategory } from '../lib/unit-bound-sku';
import { effectiveNoPo, isRenoSystemCode } from '../lib/in-house-service';
import { customizedKey, isCustomizedLine } from '../lib/so-line-customized';
import { isOnSiteWarehouse } from '../lib/non-selling-warehouse';
import { isDocumentHeld } from '../lib/document-hold';

export const mrp = new Hono<{ Bindings: Env; Variables: Variables }>();
mrp.use('*', supabaseAuth);

const SO_DONE = new Set<string>(SO_TERMINAL_STATES);
/* PO statuses that no longer supply goods. DRAFT is included: a draft PO is
   not yet committed, so it must NOT count as incoming supply — otherwise a
   draft PO would make an SO line look "covered" and hide a real shortage from
   MRP + the From-SO shortage cap (leak guard, Draft/Confirmed rollout). */
const PO_DEAD = new Set(['CANCELLED', 'DRAFT']);

const MRP_READ_CONCURRENCY = 6;

const sqlNotInList = (statuses: Iterable<string>): string =>
  `(${[...statuses].map((s) => `"${s}"`).join(',')})`;
const RENO_RUNNING = new Set(['RENO_CONFIRMED', 'RENO_IN_PROGRESS']);
const DEMAND_READ_ID_SPLITS = ['80000000-0000-0000-0000-000000000000'] as const;
const MRP_DEMAND_DONE_SQL = sqlNotInList(new Set([...SO_DONE].filter((st) => !RENO_RUNNING.has(st))));
const PO_DEAD_SQL = sqlNotInList(PO_DEAD);

type LinePlan = { order_on: string | null; deliver_on: string | null; no_po: boolean | null; supplier_id: string | null };
type EmbeddedContractLine = { id: string; supplier_id: string | null; supply_by_owner: boolean };

export type DemandRow = {
  id: string;
  issuedShortfallQty?: number;
  doc_no: string;
  item_code: string;
  description: string | null;
  item_group: string | null;
  variants: Record<string, unknown> | null;
  remark?: string | null;
  qty: number;
  warehouse_id: string | null;
  line_delivery_date: string | null;
  line_delivery_date_overridden: boolean | null;
  line_no: number | null;
  created_at: string | null;
  cancelled: boolean;
  allocated_batch_no: string | null;
  productionMaterialId?: string;
  productionOrderId?: string;
  so: {
    debtor_name: string | null;
    on_hold?: boolean | null;
    status: string;
    so_date: string | null;
    customer_delivery_date: string | null;
    amended_delivery_date: string | null;
    processing_date: string | null;
    customer_state: string | null;
    project_id?: number | null;
    sales_location: string | null;
  } | null;
};

type PoLineRow = {
  item_code: string;
  item_group: string | null;
  variants: Record<string, unknown> | null;
  qty: number;
  received_qty: number | null;
  delivery_date: string | null;
  supplier_delivery_date_2: string | null;
  supplier_delivery_date_3: string | null;
  supplier_delivery_date_4: string | null;
  warehouse_id: string | null;
  so_item_id: string | null;
  production_material_id?: string | null;
  po: {
    po_number: string; status: string; expected_at: string | null;
    supplier_delivery_date_2: string | null;
    supplier_delivery_date_3: string | null;
    supplier_delivery_date_4: string | null;
    purchase_location_id: string | null; supplier_id: string | null;
  } | null;
};

type ProductRow = { code: string; name: string | null; category: string | null };
type BalanceRow = { item_code: string; warehouse_id: string; variant_key: string | null; qty: number };

const variantKeyOf = (itemGroup: string | null | undefined, variants: unknown): string =>
  computeVariantKey(itemGroup, (variants ?? null) as VariantAttrs | null);


async function productionMaterialDemand(sb: any, scoped: <Q>(q: Q) => Q): Promise<DemandRow[]> {
  type Row = {
    id: string; item_code: string; description: string | null; qty_needed: number; qty_issued: number; qty_issued_short: number; processing_date: string | null; delivery_date: string | null; created_at: string | null;
    order: { id: string; po_number: string; purchase_location_id: string | null; project_id: number | null; status: string; on_hold: boolean } | null;
  };
  const { data, error } = await paginateAll<Row>((from, to) => scoped(sb.from('production_order_materials')
    .select('id, item_code, description, qty_needed, qty_issued, qty_issued_short, processing_date, delivery_date, created_at, order:production_orders!inner (id, po_number, purchase_location_id, project_id, status, on_hold)')
    .in('order.status', ['SUBMITTED', 'RECEIVED']))
    .order('id')
    .range(from, to));
  if (error) throw new Error(`mrp_load_failed: ${error.message}`);
  const rows = (data ?? []).filter((r) => r.order);
  return rows.flatMap((r): DemandRow[] => {
    const open = openDemandOf(r);
    const unissued = r.order!.status === 'SUBMITTED' && !r.order!.on_hold ? open.unissued : 0;
    const { shortfall } = open;
    if (unissued + shortfall <= 0) return [];
    return [{
      id: r.id, productionMaterialId: r.id, productionOrderId: r.order!.id, doc_no: r.order!.po_number, item_code: r.item_code, description: r.description,
      item_group: 'RAW', variants: null, qty: unissued + shortfall, issuedShortfallQty: shortfall, warehouse_id: r.order!.purchase_location_id, line_delivery_date: r.delivery_date, line_delivery_date_overridden: true,
      line_no: null, created_at: r.created_at, cancelled: false, allocated_batch_no: null,
      so: {
        debtor_name: null, status: 'SUBMITTED', so_date: null, customer_delivery_date: null, amended_delivery_date: null, processing_date: r.processing_date,
        customer_state: null, project_id: r.order!.project_id, sales_location: null,
      },
    }];
  });
}

function claimIssuedShortfalls(demand: DemandRow[], stockByKey: Map<string, number>, keyOf: (d: DemandRow) => string, dateOf: (d: DemandRow) => string | null): void {
  const byKey = new Map<string, DemandRow[]>();
  for (const d of demand) if (d.issuedShortfallQty) byKey.set(keyOf(d), [...(byKey.get(keyOf(d)) ?? []), d]);
  for (const [k, rows] of byKey) {
    rows.sort((a, b) => (dateOf(a) ?? '9999').localeCompare(dateOf(b) ?? '9999'));
    const asks = rows.map((d) => ({ d, qty: d.issuedShortfallQty! }));
    const { kept, balance } = claimShortfall(asks, stockByKey.get(k) ?? 0);
    stockByKey.set(k, balance);
    for (const a of asks) a.d.qty = Number(a.d.qty) - a.d.issuedShortfallQty! + (kept.includes(a) ? a.qty : 0);
  }
  for (let i = demand.length - 1; i >= 0; i -= 1) if (demand[i]!.productionMaterialId && !(Number(demand[i]!.qty) > 0)) demand.splice(i, 1);
}

type ContractLineSetting = { so_item_id: string; supplier_id: string | null; supply_by_owner: boolean };
async function ownerSuppliedGoods(sb: any, scoped: <Q>(q: Q) => Q, lines: DemandRow[], settings: Map<string, ContractLineSetting>): Promise<Set<string>> {
  const flagged = lines.filter((l) => settings.get(l.id)?.supply_by_owner);
  const { data, error } = await chunkIn<{ code: string; category: string | null; sub_category: string | null }>([...new Set(flagged.map((l) => l.item_code))], (batch, from, to) =>
    scoped(sb.from('mfg_products').select('code, category, sub_category').filter('code', 'in', pgrestInList(batch))).order('id').range(from, to));
  if (error) throw new Error(`mrp_load_failed: ${error.message}`);
  const products = new Map(data.map((p) => [p.code, p]));
  return new Set(flagged.filter((l) => {
    const p = products.get(l.item_code);
    return siteGroupOf(categoryGroupOf(p?.category ?? null), p?.sub_category) !== 'WORKS';
  }).map((l) => l.id));
}

type LinePlanRow = LinePlan & { so_item_id: string };
type ContractLineRow = EmbeddedContractLine & { so_item_id: string };
type ProjectLineSettings = { planOf: Map<string, LinePlan>; contractLineOf: Map<string, ContractLineSetting> };

type LineSettingRows = { linePlans: LinePlanRow[]; contractLines: ContractLineRow[] };

async function readLineSettingRows(sb: Parameters<typeof ownerSuppliedGoods>[0], scoped: <Q>(q: Q) => Q): Promise<LineSettingRows> {
  const [linePlans, contractLines] = await Promise.all([
    paginateAll<LinePlanRow>((from, to) =>
      scoped(sb.from('reno_beta_line_plans').select('so_item_id, order_on, deliver_on, no_po, supplier_id')).order('so_item_id').range(from, to)),
    paginateAhead<ContractLineRow>((from, to) =>
      scoped(sb.from('reno_doc_lines').select('id, so_item_id, supplier_id, supply_by_owner').not('so_item_id', 'is', null)).order('id').range(from, to)),
  ]);
  const readError = linePlans.error ?? contractLines.error;
  if (readError) throw new Error(`mrp_load_failed: ${readError.message}`);
  return { linePlans: linePlans.data ?? [], contractLines: contractLines.data ?? [] };
}

function projectLineSettings(rows: LineSettingRows, projectLineIds: ReadonlySet<string>): ProjectLineSettings {
  const planOf = new Map(rows.linePlans.filter((linePlan) => projectLineIds.has(linePlan.so_item_id)).map((linePlan) => [linePlan.so_item_id, linePlan] as const));
  const contractLineOf = new Map<string, ContractLineSetting>();
  const ownContractLines = rows.contractLines.filter((contractLine) => projectLineIds.has(contractLine.so_item_id));
  for (const contractLine of ownContractLines.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    contractLineOf.set(contractLine.so_item_id, { so_item_id: contractLine.so_item_id, supplier_id: contractLine.supplier_id, supply_by_owner: contractLine.supply_by_owner });
  }
  return { planOf, contractLineOf };
}

export const saveMaterialWarehouse = (sb: any, materialId: string, warehouseId: string, companyId: number) =>
  sb.from('production_order_materials').update({ warehouse_id: warehouseId }).eq('id', materialId).eq('company_id', companyId);

async function materialWarehouses(sb: any, scoped: <Q>(q: Q) => Q, ids: string[]): Promise<Map<string, string>> {
  const { data, error } = await chunkIn<{ id: string; warehouse_id: string | null }>(ids, (batch, from, to) =>
    scoped(sb.from('production_order_materials').select('id, warehouse_id').in('id', batch)).order('id').range(from, to));
  if (error) throw new Error(`mrp_load_failed: ${error.message}`);
  return new Map(data.flatMap((m) => (m.warehouse_id ? [[m.id, m.warehouse_id] as const] : [])));
}

export type MrpLine = {
  soItemId: string;
  productionMaterialId?: string;
  productionOrderId?: string;
  soDocNo: string;
  debtorName: string | null;
  projectId: number | null;
  projectCode: string | null;
  projectName: string | null;
  plannedSupplier?: { supplierId: string; code: string; name: string } | null;
  customerState: string | null;
  soDate: string | null;
  deliveryDate: string | null;
  processingDate: string | null;
  orderByDate: string | null;
  qty: number;
  source: AllocSource;
  poNumber: string | null;
  poEta: string | null;
  shortageQty: number;
  stockQty: number;
  poSupplierId: string | null;
  poSupplierName: string | null;
};

export type MrpSku = {
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  itemCode: string;
  variantKey: string;
  stockWhere?: Array<{ code: string; qty: number }>;
  variantLabel: string | null;
  description: string | null;
  category: string | null;
  qtyNeeded: number;
  stock: number;
  poOutstanding: number;
  shortage: number;
  mainSupplierCode: string | null;
  mainSupplierName: string | null;
  suppliers: Array<{ supplierId: string; code: string; name: string; isMain: boolean }>;
  lines: MrpLine[];
};

type SofaSet = {
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  soItemId: string;
  soDocNo: string;
  lineNo: number | null;
  createdAt: string | null;
  debtorName: string | null;
  projectId: number | null;
  projectCode: string | null;
  projectName: string | null;
  plannedSupplier?: { supplierId: string; code: string; name: string } | null;
  customerState: string | null;
  soDate: string | null;
  deliveryDate: string | null;
  processingDate: string | null;
  orderByDate: string | null;
  itemCode: string;
  variantKey: string;
  description: string | null;
  variantLabel: string | null;
  modules: string[];
  colour: string | null;
  qty: number;
  orderedQty: number;
  stockQty: number;
  shortageQty: number;
  poNumber: string | null;
  poEta: string | null;
  poSupplierId: string | null;
  poSupplierName: string | null;
  suppliers: Array<{ supplierId: string; code: string; name: string; isMain: boolean }>;
};

const deliveryOf = (r: DemandRow): string | null => effectiveSoDelivery({
  line_delivery_date: r.line_delivery_date,
  line_delivery_date_overridden: r.line_delivery_date_overridden,
  amended_delivery_date: r.so?.amended_delivery_date,
  customer_delivery_date: r.so?.customer_delivery_date,
});

export function isProjectService(d: DemandRow): boolean {
  return d.so?.project_id != null;
}

export function projectDemandLine(
  r: DemandRow,
  plan: { order_on: string | null; deliver_on: string | null; no_po: boolean | null } | undefined,
): DemandRow[] {
  if (isRenoSystemCode(r.item_code)) return [];
  if (effectiveNoPo(plan?.no_po, r.item_code)) return [];
  const so = r.so && plan?.order_on ? { ...r.so, processing_date: plan.order_on } : r.so;
  const line = plan?.deliver_on ? { ...r, so, line_delivery_date: plan.deliver_on, line_delivery_date_overridden: true } : { ...r, so };
  return [line];
}

function byDateAsc(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a < b ? -1 : 1;
}

export type UnmatchedCommitment = {
  warehouseId: string | null;
  warehouseCode: string | null;
  itemCode: string;
  variantKey: string;
  poNumber: string;
  qty: number;
};

export type MrpResult = {
  asOf: string;
  categories: string[];
  warehouses: unknown[];
  skus: MrpSku[];
  sofaSets: SofaSet[];
  unmatchedCommitments: UnmatchedCommitment[];
  undated: {
    lines: number;
    shortageUnits: number;
    sofaSets: number;
    sofaShortageUnits: number;
    hidden: boolean;
  };
  totals: {
    skuCount: number;
    shortageSkuCount: number;
    shortageUnits: number;
    sofaSetCount: number;
    sofaSetShortageCount: number;
    unmatchedCommitmentUnits: number;
  };
};

export type SoLineCoverage = { source: AllocSource; po: string | null; eta: string | null };

async function deliveredAndReturnedForMrp(sb: Parameters<typeof computeMrp>[0], soDocNos: string[], stepTimer: StepTimer | undefined): Promise<Map<string, { delivered: number; returned: number }>> {
  return (await deliveredAndReturnedBySoNumber(sb, soDocNos, stepTimer)) ?? soDeliverableRemaining(sb, soDocNos, { stepTimer, readLinkedBySoNumber: true });
}

export async function computeMrp(
  sb: any,
  opts: {
    catFilter: string | null;
    whFilter: string | null;
    includeUndated: boolean;
    /* WHICH COMPANY'S BOOKS. REQUIRED — `null` is the explicit "no company
       scoping" (single-company Houzs / pre-migration / cold-start), and it must
       be TYPED OUT rather than achieved by silence.

       It was optional until 2026-07-17 and the comment below already argued why
       that is wrong; it just was not applied to this line. The cost, twice, in
       one day: both HEADLESS callers omitted it — an agent has no request and
       therefore no company, so the parameter's default answered for them.
       procurement-agent pooled Houzs + 2990 demand and would have filed one
       company's SO lines under the other's PO (#710); cs-agent promised
       customers delivery dates backed by the other company's stock (#712). Both
       looked exactly like working code, and this signature is what let them.

       An optional scoping parameter is a trap whose default is "wrong": it
       offers a correct answer and accepts no answer, and no-answer is
       indistinguishable from not-knowing-to-answer. Required means a new caller
       must decide; `null`/`undefined` says they did.

       `undefined` is in the type but the KEY IS NOT OPTIONAL — that is the whole
       mechanism. `companyId?:` lets a caller omit it and say nothing;
       `companyId: number | null | undefined` makes them type the word. Same
       runtime behaviour for the honest callers (activeCompanyId(c) returns
       `number | undefined` and still passes unchanged), but silence is no longer
       spellable. */
    companyId: number | null | undefined;
    /* The Procurement Agent's approved lead-time buffers (per-supplier
       punctuality, per-season). REQUIRED, not optional, on purpose: the PO
       convert applies these to the date it commits, so an order-by hint
       computed without them would tell you to order LATER than the PO asks the
       supplier to deliver — the two would disagree by exactly the buffer, which
       is the drift this codebase keeps paying for. Making it required means a
       new caller cannot forget; pass NO_BUFFERS explicitly to opt out. */
    leadBuffers: LeadBuffers;
    itemCodes?: readonly string[] | null;
    focusLineIds?: readonly string[] | null;
    withCategories?: boolean;
    stepTimer?: StepTimer;
  },
): Promise<MrpResult> {
  const { catFilter, whFilter, includeUndated, companyId, leadBuffers } = opts;
  const codeList = opts.itemCodes == null ? null : [...new Set(opts.itemCodes.filter((code) => !!code))];
  const codeSet = codeList == null ? null : new Set(codeList);

  const scoped = <Q>(q: Q): Q =>
    companyId != null ? (q as unknown as { eq(c: string, v: unknown): Q }).eq('company_id', companyId) : q;

  const leadBaseProm = eager(loadLeadTimeBase(
    scoped(sb.from('mrp_category_lead_times').select(LEAD_TIME_SELECT)),
  ));
  const leadOverridesProm = eager(loadSupplierCategoryOverrides(
    scoped(sb.from('mrp_supplier_category_lead_times').select(LEAD_OVERRIDE_SELECT)),
  ));
  const catRowsProm = eager(codeList != null || !opts.withCategories
    ? Promise.resolve({ data: [] as Array<{ category: string | null }>, error: null })
    : paginateAll<{ category: string | null }>((from, to) =>
      scoped(sb.from('mfg_products').select('category')).order('id').range(from, to)));
  const balancesProm = eager(codeList != null
    ? chunkIn<BalanceRow>(codeList, (batch, from, to) => scoped(sb.from('inventory_balances').select('item_code, warehouse_id, variant_key, qty'))
      .filter('item_code', 'in', pgrestInList(batch))
      .order('item_code').order('warehouse_id').order('variant_key').order('company_id').range(from, to))
    : paginateAll<BalanceRow>((from, to) => {
      const q = scoped(sb.from('inventory_balances').select('item_code, warehouse_id, variant_key, qty'));
      return q.order('item_code').order('warehouse_id').order('variant_key').order('company_id').range(from, to);
    }));
  const lineSettingRowsProm = eager(readLineSettingRows(sb, scoped));
  const poRawProm = eager(paginateAll<PoLineRow>((from, to) => scoped(sb
    .from('purchase_order_items')
    .select(`
      item_code, item_group, variants, qty, received_qty, delivery_date,
      supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4,
      warehouse_id, so_item_id, production_material_id,
      po:purchase_orders!inner ( po_number, status, expected_at, supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4, purchase_location_id, supplier_id )
    `)
    .not('po.status', 'in', PO_DEAD_SQL))
    .order('id')
    .range(from, to)));
  const materialsProm = eager(productionMaterialDemand(sb, scoped).then(async (materials) => ({
    materials,
    warehouseOf: await materialWarehouses(sb, scoped, materials.map((material) => material.id)),
  })));
  const committedForLivePosProm = eager(poRawProm.then(async (readPoRaw) => {
    const livePoNumbers = ((readPoRaw().data ?? []) as unknown as PoLineRow[])
      .flatMap((poLine) => (poLine.po && !PO_DEAD.has(poLine.po.status) ? [poLine.po.po_number] : []));
    return loadCommittedShipments(sb, scoped, livePoNumbers);
  }));

  const leadBase = (await leadBaseProm)();
  const leadOverrides = (await leadOverridesProm)();
  opts.stepTimer?.lap('lead-times');
  const orderByOf = (
    deliveryDate: string | null,
    category: string | null,
    whId: string | null,
    supplierId: string | null,
    supplierCode: string | null,
  ): string | null =>
    subtractCalendarDays(
      deliveryDate,
      resolveLeadDays(leadBase, leadOverrides, leadBuffers, {
        warehouseId: whId,
        category,
        supplierId,
        supplierCode,
        deliveryDate,
      }).total,
    );

  const DEMAND_SELECT = `
      id, doc_no, item_code, description, item_group, variants, remark, qty, warehouse_id, line_delivery_date, line_delivery_date_overridden, line_no, created_at, cancelled, allocated_batch_no,
      so:mfg_sales_orders!inner ( debtor_name, status, on_hold, so_date, customer_delivery_date, amended_delivery_date, processing_date, customer_state, sales_location, project_id )
    `;
  const unsuppliedCodes = new Set<string>();
  if (codeList != null && opts.focusLineIds != null) {
    const bal = (await balancesProm)();
    const po = (await poRawProm)();
    opts.stepTimer?.lap('focus-supply');
    if (!bal.error && !po.error) {
      const supplied = new Set<string>();
      for (const b of bal.data ?? []) if (Number(b.qty ?? 0) !== 0) supplied.add(b.item_code);
      for (const r of (po.data ?? []) as unknown as PoLineRow[]) if (r.item_code) supplied.add(r.item_code);
      for (const code of codeList) if (!supplied.has(code)) unsuppliedCodes.add(code);
    }
  }
  const wholeCodes = codeList == null ? null : codeList.filter((code) => !unsuppliedCodes.has(code));
  const focusIds = unsuppliedCodes.size === 0 ? [] : [...new Set(opts.focusLineIds ?? [])];
  const demandOf = (narrow: (q: any) => any) => (batchFrom: number, batchTo: number) => narrow(scoped(sb // eslint-disable-line @typescript-eslint/no-explicit-any
    .from('mfg_sales_order_items')
    .select(DEMAND_SELECT)
    .eq('cancelled', false)
    .not('so.status', 'in', MRP_DEMAND_DONE_SQL)))
    .order('id')
    .range(batchFrom, batchTo);
  const { data: demandRaw, error: demandErr } = wholeCodes != null
    ? await Promise.all([
      chunkIn<DemandRow>(wholeCodes, (batch, from, to) => demandOf((query) => query.filter('item_code', 'in', pgrestInList(batch)))(from, to), undefined, paginateAhead),
      chunkIn<DemandRow>(focusIds, (batch, from, to) => demandOf((q) => q.in('id', batch))(from, to)),
    ]).then(([whole, focus]) => ({
      error: whole.error ?? focus.error,
      data: [...whole.data, ...focus.data.filter((d) => unsuppliedCodes.has(d.item_code))]
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    }))
    : (await readIdRangesInParallel<DemandRow>(DEMAND_READ_ID_SPLITS, (window) => {
      let query = scoped(sb
        .from('mfg_sales_order_items')
        .select(DEMAND_SELECT)
        .eq('cancelled', false)
        .not('so.status', 'in', MRP_DEMAND_DONE_SQL));
      if (window.fromId != null) query = query.gte('id', window.fromId);
      if (window.afterId != null) query = query.gt('id', window.afterId);
      if (window.beforeId != null) query = query.lt('id', window.beforeId);
      return measureStep(opts.stepTimer, 'demand-range-page', query.order('id').range(0, PAGE - 1));
    }))
      ?? await paginateAhead<DemandRow>((from, to) => measureStep(opts.stepTimer, from === 0 ? 'demand-first-page' : 'demand-ahead-page', scoped(sb
      .from('mfg_sales_order_items')
      .select(DEMAND_SELECT)
      .eq('cancelled', false)
      .not('so.status', 'in', MRP_DEMAND_DONE_SQL))
      .order('id')
      .range(from, to)));
  if (demandErr) throw new Error(`mrp_load_failed: ${demandErr.message}`);
  opts.stepTimer?.lap('demand');

  const demandOpen = ((demandRaw ?? []) as unknown as DemandRow[]).filter(
    (r) => r.item_code && r.item_code !== 'RENO-CREDIT' && r.so && !isDocumentHeld(r.so) && (!SO_DONE.has(r.so.status) || (RENO_RUNNING.has(r.so.status) && r.so.project_id != null)) && r.qty > 0,
  );
  const projectLineIds = new Set(demandOpen.filter((r) => r.so?.project_id != null).map((r) => r.id));
  const { planOf, contractLineOf } = projectLineSettings((await lineSettingRowsProm)(), projectLineIds);
  opts.stepTimer?.lap('line-plans');
  const ownerSuppliedProm = eager(ownerSuppliedGoods(sb, scoped, demandOpen, contractLineOf));
  const plannedSupplierIdOf = (soItemId: string): string | null => planOf.get(soItemId)?.supplier_id ?? contractLineOf.get(soItemId)?.supplier_id ?? null;
  const plannedIds = [...new Set(demandOpen.flatMap((r) => { const id = plannedSupplierIdOf(r.id); return id ? [id] : []; }))];
  const plannedSuppliersProm = plannedIds.length > 0
    ? eager(Promise.resolve(sb.from('suppliers').select('id, code, name').in('id', plannedIds)) as Promise<{ data: unknown[] | null; error: { message: string } | null }>)
    : null;
  const ownerSupplied = (await ownerSuppliedProm)();
  opts.stepTimer?.lap('owner-supplied');
  const plannedById = new Map<string, { supplierId: string; code: string; name: string }>();
  if (plannedSuppliersProm) {
    const { data: plannedRows, error: plannedErr } = (await plannedSuppliersProm)();
    if (plannedErr) throw new Error(`mrp_load_failed: ${plannedErr.message}`);
    for (const s of (plannedRows ?? []) as Array<{ id: string; code: string; name: string }>) plannedById.set(s.id, { supplierId: s.id, code: s.code, name: s.name });
  }
  opts.stepTimer?.lap('planned-suppliers');
  const plannedSupplierOf = (soItemId: string) => plannedById.get(plannedSupplierIdOf(soItemId) ?? '') ?? null;
  const demandPlanned = demandOpen.flatMap((r): DemandRow[] => {
    if (r.so?.project_id == null) return [r];
    if (ownerSupplied.has(r.id)) return [];
    return projectDemandLine(r, planOf.get(r.id));
  });
  const { materials, warehouseOf: materialWarehouseOf } = (await materialsProm)();
  opts.stepTimer?.lap('materials');
  const materialDemand = materials
    .filter((d) => codeSet == null || (codeSet.has(d.item_code) && !unsuppliedCodes.has(d.item_code)));
  const demandActive = [...demandPlanned, ...materialDemand.map((d) => ({ ...d, warehouse_id: materialWarehouseOf.get(d.id) ?? d.warehouse_id }))];
  const isDatedLine = (r: DemandRow): boolean => deliveryOf(r) !== null;
  const demandDocNos = [...new Set(demandPlanned.map((d) => d.doc_no).filter(Boolean))];
  const docBatches: string[][] = [];
  for (let batchStart = 0; batchStart < demandDocNos.length; batchStart += 200) docBatches.push(demandDocNos.slice(batchStart, batchStart + 200));
  const deliverablePartsProm = eager(mapBounded(docBatches, MRP_READ_CONCURRENCY, (batch) =>
    measureStep(opts.stepTimer, 'deliverable-batch', deliveredAndReturnedForMrp(sb, batch, opts.stepTimer))));
  const projectIds = [...new Set(demandActive.map((r) => r.so?.project_id).filter((x): x is number => x != null))];
  const projectById = new Map<number, { code: string | null; name: string | null; customer: string | null; state: string | null }>();
  if (projectIds.length > 0) {
    let projQ = sb.schema('public').from('projects').select('id, code, name, customer_name, state').in('id', projectIds);
    if (companyId != null) projQ = projQ.eq('company_id', companyId);
    const { data: projRows, error: projErr } = await projQ;
    if (projErr) throw new Error(`mrp_load_failed: ${projErr.message}`);
    for (const p of (projRows ?? []) as Array<{ id: number; code: string | null; name: string | null; customer_name: string | null; state: string | null }>) projectById.set(Number(p.id), { customer: p.customer_name, state: p.state, code: p.code, name: p.name });
  }
  opts.stepTimer?.lap('projects');
  const customerOf = (r: DemandRow): string | null => r.so?.debtor_name ?? (r.so?.project_id == null ? null : projectById.get(Number(r.so.project_id))?.customer ?? null);
  const stateOf = (r: DemandRow): string | null => r.so?.customer_state ?? (r.so?.project_id == null ? null : projectById.get(Number(r.so.project_id))?.state ?? null);
  const projectOf = (r: DemandRow): { projectId: number | null; projectCode: string | null; projectName: string | null } => {
    const id = r.so?.project_id ?? null;
    const p = id == null ? undefined : projectById.get(Number(id));
    return { projectId: id == null ? null : Number(id), projectCode: p?.code ?? null, projectName: p?.name ?? null };
  };

  const deliverable = new Map<string, { delivered: number; returned: number }>();
  const parts = (await deliverablePartsProm)();
  opts.stepTimer?.lap('deliverable');
  for (const part of parts) {
    for (const [soItemId, d] of part) deliverable.set(soItemId, d);
  }
  const deliveredNetOf = (soItemId: string): number => {
    const d = deliverable.get(soItemId);
    if (!d) return 0;
    return Math.max(0, (d.delivered ?? 0) - (d.returned ?? 0));
  };
  const effQtyOf = (r: DemandRow): number => Math.max(0, r.qty - deliveredNetOf(r.id));
  const demand = demandActive.filter((r) => effQtyOf(r) > 0);

  const fabricEnrichProm = eager(enrichLinesWithFabricSupplierCode(
    sb,
    { get: (k: unknown) => (k === 'companyId' ? companyId ?? undefined : undefined) },
    demand as unknown as Array<Record<string, unknown>>,
  ));

  const prodByCode = new Map<string, ProductRow>();
  const demandCodes = [...new Set(demand.map((d) => d.item_code).filter((c): c is string => !!c))];
  const { data: prods, error: prodErr } = await chunkIn<ProductRow>(demandCodes, (batch, from, to) => scoped(sb
    .from('mfg_products')
    .select('code, name, category')
    .filter('code', 'in', pgrestInList(batch)))
    .order('id')
    .range(from, to));
  (await fabricEnrichProm)();
  opts.stepTimer?.lap('products-fabric');
  if (prodErr) throw new Error(`mrp_load_failed: ${prodErr.message}`);
  for (const p of prods) prodByCode.set(p.code, p);
  const boundLine = (group: string | null | undefined, code: string | null | undefined): boolean =>
    isHardBoundLine(group, code) || isUnitBoundCategory(prodByCode.get(code ?? '')?.category);

  const categorySet = new Set<string>();
  const { data: catRows, error: catErr } = (await catRowsProm)();
  if (catErr) throw new Error(`mrp_load_failed: ${catErr.message}`);
  opts.stepTimer?.lap('categories');
  for (const c of catRows ?? []) {
    if (c.category) categorySet.add(c.category);
  }

  const { data: warehouses } = await scoped(sb
    .from('warehouses')
    .select('id, code, name, is_default')
    .eq('is_active', true))
    .order('code');
  const whById = new Map<string, { code: string; name: string }>();
  opts.stepTimer?.lap('warehouses');
  for (const w of (warehouses ?? []) as Array<{ id: string; code: string; name: string }>) {
    whById.set(w.id, { code: w.code, name: w.name });
  }

  const soWarehouseMasters: SoWarehouseMasters = {
    warehouses: (warehouses ?? []) as Array<{ id: string; code: string; name: string; is_default: boolean | null }>,
    stateMappings: ((await scoped(
      sb.from('state_warehouse_mappings').select('state, warehouse_id'),
    )).data ?? []) as Array<{ state: string | null; warehouse_id: string | null }>,
  };
  opts.stepTimer?.lap('state-mappings');
  for (const d of demand) {
    d.warehouse_id = resolveLineWarehouseId(d.warehouse_id, d.so, soWarehouseMasters);
    if (d.productionMaterialId && !d.warehouse_id) d.warehouse_id = (warehouses ?? [])[0]?.id ?? null;
  }

  const { data: balances, error: balErr } = (await balancesProm)();
  if (balErr) throw new Error(`mrp_load_failed: ${balErr.message}`);
  opts.stepTimer?.lap('stock');
  const stockByKey = new Map<string, number>();
  const stockWhereByKey = new Map<string, Map<string, number>>();
  for (const b of balances ?? []) {
    const whCode = b.warehouse_id ? whById.get(b.warehouse_id)?.code ?? null : null;
    if (isOnSiteWarehouse(whCode)) continue;
    const k = composite(b.warehouse_id ?? null, b.item_code, b.variant_key ?? '');
    stockByKey.set(k, (stockByKey.get(k) ?? 0) + (b.qty ?? 0));
    if (whCode && (b.qty ?? 0) !== 0) {
      const where = stockWhereByKey.get(k) ?? new Map<string, number>();
      where.set(whCode, (where.get(whCode) ?? 0) + (b.qty ?? 0));
      stockWhereByKey.set(k, where);
    }
  }
  claimIssuedShortfalls(demand, stockByKey, (d) => composite(d.warehouse_id ?? null, d.item_code, variantKeyOf(d.item_group, d.variants)), (d) => d.line_delivery_date ?? null);
  const stockWhereOf = (k: string): Array<{ code: string; qty: number }> =>
    [...(stockWhereByKey.get(k) ?? new Map<string, number>())].filter(([, qty]) => qty > 0).map(([code, qty]) => ({ code, qty }));

  const { data: poRaw, error: poErr } = (await poRawProm)();
  if (poErr) throw new Error(`mrp_load_failed: ${poErr.message}`);
  opts.stepTimer?.lap('po-lines');
  type PoSupply = { poNumber: string; eta: string | null; qtyLeft: number; supplierId: string | null };
  const poByKey = new Map<string, PoSupply[]>();
  const poOutstandingByKey = new Map<string, number>();
  const poSupplierIds = new Set<string>();
  const poDrafts: PoSupplyEntry[] = [];
  const dedicatedReceivedByLine = new Map<string, number>();
  const dedicatedOpenByLine = new Map<string, PoSupply[]>();
  const boundCompany = companyId === HARD_BOUND_COMPANY_ID;
  const demandBoundById = new Set(
    demandActive.filter((d) => boundLine(d.item_group, d.item_code) || isCustomizedLine(d.remark)).map((d) => d.id),
  );
  const dedicatedLineOf = (r: PoLineRow): string | null => {
    if (r.production_material_id) return r.production_material_id;
    if (r.so_item_id && projectLineIds.has(String(r.so_item_id))) return String(r.so_item_id);
    return boundCompany && r.so_item_id && (boundLine(r.item_group, r.item_code) || demandBoundById.has(String(r.so_item_id)))
      ? String(r.so_item_id) : null;
  };
  for (const r of (poRaw ?? []) as unknown as PoLineRow[]) {
    if (!r.po || PO_DEAD.has(r.po.status)) continue;
    const rr = r as unknown as Record<string, string | null | undefined>;
    const poh = r.po as unknown as Record<string, string | null | undefined>;
    const lineEta = effectiveDelivery(
      r.delivery_date,
      rr.supplierDeliveryDate2 ?? r.supplier_delivery_date_2,
      rr.supplierDeliveryDate3 ?? r.supplier_delivery_date_3,
      rr.supplierDeliveryDate4 ?? r.supplier_delivery_date_4,
    );
    const headerEta = effectiveDelivery(
      r.po.expected_at,
      poh.supplierDeliveryDate2 ?? r.po.supplier_delivery_date_2,
      poh.supplierDeliveryDate3 ?? r.po.supplier_delivery_date_3,
      poh.supplierDeliveryDate4 ?? r.po.supplier_delivery_date_4,
    );
    const eta = lineEta ?? headerEta ?? null;
    const left = (r.qty ?? 0) - (r.received_qty ?? 0);
    const dedicatedTo = dedicatedLineOf(r);
    if (dedicatedTo) {
      const soItemId = dedicatedTo;
      const got = Number(r.received_qty ?? 0);
      if (got > 0) dedicatedReceivedByLine.set(soItemId, (dedicatedReceivedByLine.get(soItemId) ?? 0) + got);
      if (left > 0) {
        const open = dedicatedOpenByLine.get(soItemId) ?? [];
        open.push({ poNumber: r.po.po_number, eta, qtyLeft: left, supplierId: r.po.supplier_id ?? null });
        dedicatedOpenByLine.set(soItemId, open);
        if (r.po.supplier_id) poSupplierIds.add(r.po.supplier_id);
      }
      continue;
    }
    if (left <= 0) continue;
    const poWh = r.warehouse_id ?? r.po.purchase_location_id ?? null;
    const k = composite(poWh, r.item_code, variantKeyOf(r.item_group, r.variants));
    poDrafts.push({
      bucketKey: k, poNumber: r.po.po_number, eta, qtyLeft: left, supplierId: r.po.supplier_id ?? null,
    });
    if (r.po.supplier_id) poSupplierIds.add(r.po.supplier_id);
  }

  /* ── 4b. Remove what is already spoken for (2026-07-31) ─────────────────────
     Units a ship-before-arrival already owns are not supply: the receipt is
     going to hand them to that shipment (fn_reconcile_dropship_batch), not to a
     new Sales Order. Deduct them from the PO pool and ADD THE SAME UNITS BACK to
     the bucket's on-hand figure — the OUT movement already took them off
     inventory_balances, so deducting alone would count the commitment twice.
     applyCommittedSupply guarantees the two are the same number in the same
     bucket; see its contract. */
  const draftPoNumbers = new Set(poDrafts.map((d) => d.poNumber));
  const committed = new Map([...(await committedForLivePosProm)()]
    .filter(([, commitment]) => draftPoNumbers.has(commitment.batchNo)));
  opts.stepTimer?.lap('committed');
  const supply = applyCommittedSupply(poDrafts, committed);
  const unmatchedCommitments: UnmatchedCommitment[] = supply.unmatched.map((u) => ({
    warehouseId: u.warehouseId,
    warehouseCode: u.warehouseId ? (whById.get(u.warehouseId)?.code ?? null) : null,
    itemCode: u.itemCode,
    variantKey: u.variantKey,
    poNumber: u.batchNo,
    qty: u.qty,
  }));
  if (unmatchedCommitments.length > 0) {
    /* eslint-disable-next-line no-console */
    console.warn('[mrp] committed shipments with no open PO supply to deduct from:',
      unmatchedCommitments.map((u) => `${u.itemCode} x${u.qty} vs ${u.poNumber}`).join('; '));
  }
  for (const [bucketKey, addBack] of supply.stockAddBack) {
    stockByKey.set(bucketKey, (stockByKey.get(bucketKey) ?? 0) + addBack);
  }
  for (const e of supply.entries) {
    const arr = poByKey.get(e.bucketKey) ?? [];
    arr.push({ poNumber: e.poNumber, eta: e.eta, qtyLeft: e.qtyLeft, supplierId: e.supplierId });
    poByKey.set(e.bucketKey, arr);
    poOutstandingByKey.set(e.bucketKey, (poOutstandingByKey.get(e.bucketKey) ?? 0) + e.qtyLeft);
  }

  const batchClaims = collectBatchClaims(demand.map((d) => ({
    soItemId: d.id,
    bucketKey: composite(d.warehouse_id ?? null, d.item_code, variantKeyOf(d.item_group, d.variants)),
    allocatedBatchNo: d.allocated_batch_no
      ?? (d as unknown as Record<string, string | null>).allocatedBatchNo ?? null,
    remainingQty: effQtyOf(d),
  })));

  type BindRow = { item_code: string; is_main_supplier: boolean; supplier_id: string; supplier: { code: string; name: string } | Array<{ code: string; name: string }> | null };
  const codes = [...new Set(demand.map((d) => d.item_code))];
  const bindingsProm = codes.length > 0
    ? eager(readMfgProductBindings<BindRow>(sb, {
      codes,
      companyId,
      select: 'item_code, is_main_supplier, supplier_id, supplier:suppliers(code, name)',
    }))
    : null;

  const supplierNameById = new Map<string, string>();
  if (poSupplierIds.size > 0) {
    const { data: poSups, error: supErr } = await chunkIn<{ id: string; name: string }>(
      [...poSupplierIds],
      (batch, from, to) => scoped(sb.from('suppliers').select('id, name').in('id', batch)).order('id').range(from, to),
    );
    if (supErr) throw new Error(`mrp_load_failed: ${supErr.message}`);
    opts.stepTimer?.lap('po-suppliers');
    for (const s of poSups) supplierNameById.set(s.id, s.name);
  }
  for (const arr of poByKey.values()) arr.sort((a, b) => byDateAsc(a.eta, b.eta));

  type SupplierOpt = { supplierId: string; code: string; name: string; isMain: boolean };
  const mainByCode = new Map<string, { id: string; code: string; name: string }>();
  const suppliersByCode = new Map<string, SupplierOpt[]>();
  if (bindingsProm) {
    const { data: binds, error: bindErr } = (await bindingsProm)();
    if (bindErr) throw new Error(`mrp_load_failed: ${bindErr.message}`);
    opts.stepTimer?.lap('bindings');
    for (const b of binds) {
      const s = Array.isArray(b.supplier) ? b.supplier[0] : b.supplier;
      if (!s) continue;
      const arr = suppliersByCode.get(b.item_code) ?? [];
      if (arr.some((x) => x.supplierId === b.supplier_id)) continue;
      arr.push({ supplierId: b.supplier_id, code: s.code, name: s.name, isMain: b.is_main_supplier });
      suppliersByCode.set(b.item_code, arr);
      if (!mainByCode.has(b.item_code)) mainByCode.set(b.item_code, { id: b.supplier_id, code: s.code, name: s.name });
    }
  }

  type Bucket = { whId: string | null; code: string; vkey: string; vlabel: string; rows: DemandRow[] };
  const catFromGroup = (g: string | null | undefined): string | null => {
    const s = (g ?? '').trim().toUpperCase();
    if (s.includes('BEDFRAME')) return 'BEDFRAME';
    if (s.includes('SOFA')) return 'SOFA';
    if (s.includes('MATTRESS')) return 'MATTRESS';
    if (s.includes('ACCESSOR')) return 'ACCESSORY';
    if (s.includes('SERVICE')) return 'SERVICE';
    return null;
  };
  const demandByKey = new Map<string, Bucket>();
  for (const d of demand) {
    const prod = prodByCode.get(d.item_code);
    const cat = prod?.category ?? catFromGroup(d.item_group);
    if (isServiceLine({ itemGroup: d.item_group, itemCode: d.item_code, category: cat }) && !isProjectService(d)) continue;
    if (catFilter && cat !== catFilter) continue;
    if (cat === 'SOFA') continue;
    const whId = d.warehouse_id ?? null;
    const remarkKey = customizedKey(d.remark);
    const vkey = `${variantKeyOf(d.item_group, d.variants)}${remarkKey ? `|remark:${remarkKey}` : ''}`;
    const k = composite(whId, d.item_code, vkey);
    const summary = buildVariantSummary(d.item_group, d.variants);
    const vlabel = remarkKey ? [summary, `Customized: ${(d.remark ?? '').trim()}`].filter(Boolean).join(' · ') : summary;
    const bucket = demandByKey.get(k)
      ?? { whId, code: d.item_code, vkey, vlabel, rows: [] };
    bucket.rows.push(d);
    demandByKey.set(k, bucket);
  }

  let undatedLines = 0;
  let undatedShortageUnits = 0;
  let undatedSofaSets = 0;
  let undatedSofaShortageUnits = 0;

  const skus: MrpSku[] = [];
  for (const [k, bucket] of demandByKey.entries()) {
    const { whId, code, vlabel, rows } = bucket;
    const prod = prodByCode.get(code);
    rows.sort((a, b) => {
      const byDate = byDateAsc(deliveryOf(a), deliveryOf(b));
      if (byDate !== 0) return byDate;
      return (a.doc_no ?? '').localeCompare(b.doc_no ?? '');
    });

    const bucketStock = openBucketStock(stockByKey.get(k) ?? 0, batchClaims.qtyByBucket.get(k) ?? 0);
    const ownPo = poByKey.get(k) ?? [];
    const poQueue: PoSupply[] = ownPo.map((p) => ({ ...p })).sort((a, b) => byDateAsc(a.eta, b.eta));

    const lines: MrpLine[] = [];
    let qtyNeeded = 0;
    for (const r of rows) {
      const eff = effQtyOf(r);
      let need = eff;
      /* BOUND LINE (company 1, bedframe / `(SP)` mattress / custom pillow). Drawn at
         STOCK, and only at stock, and the distinction is the whole design:

           · STOCK IS A CLAIM ON GOODS THAT EXIST. The stored allocator decides
             READY/PENDING from it, and for company 1 it decides that a bound line
             lights only from its OWN received purchase order (bug 0572). So here
             a bound line takes its own receipt and never the bucket — which is
             what stops the migrated blank-variant units from covering a typed
             line that will never actually be handed them, and equally what stops
             a shortage being reported for goods already received on its own PO.
           · A PURCHASE ORDER IS A PLAN. MRP exists to answer "what must I buy",
             and a purchase order already on order for this exact bucket is a
             legitimate answer to "you do not need to buy this again" — but ONLY
             where that purchase order can actually become this line's supply.

         SO A BOUND LINE IS OFFERED ITS OWN DEDICATED PO AND NOTHING ELSE (owner
         2026-09-09, "修,但只能动 Houzs Century"). This used to fall through to the
         pooled queue after the dedicated one, and that produced the exact mirror
         of bug 0572 on the other screen: MRP reported the line as covered by a
         purchase order belonging to nobody, while the stored allocator — which
         accepts only the line's OWN purchase order — left it PENDING for ever.
         The buyer read "already on order", the order never moved, and nothing
         said so. Measured on prod 2026-09-09: 10 of the 126 proceeded company-1
         bedframe/sofa lines carrying no purchase order of their own were masked
         this way.

         THE OBJECTION THIS REPLACES, AND WHY IT NO LONGER STANDS. The previous
         comment kept the pooled fallback because removing it made
         `po-so-coverage` (layer c, the inverted MRP coverage) answer that an
         unlinked purchase order serves nobody — the screen the buyer uses to see
         who a PO is for. That reasoning was right about the mechanism and never
         measured its scale. The population it protects is every company-1 OPEN,
         UNLINKED purchase-order line on a hard-bound item, and on prod
         2026-09-09 that is FIVE lines on TWO purchase orders — `HC-PO-009024`
         and `HC-PO-010085` — neither carrying a "From SOs" provenance note, and
         both already on the repair list for the same underlying reason (their
         lines should be linked to the sales order they were raised for;
         docs/mrp-stock-vs-bound-rules-2026-09-09.md §3). A layer-(c) guess that
         the readiness engine will never honour is not worth keeping for two
         documents that need a layer-(b) link anyway.

         POOLED SUPPLY IS STILL REPORTED, which is the part that keeps the page
         honest: `poOutstanding` on the SKU row still counts that purchase order.
         What changes is only that it may no longer be named as THIS line's
         cover, so the line reads as the shortage it is. Company 2 is untouched —
         `boundCompany` gates the whole branch. */
      const bound = boundCompany && (boundLine(r.item_group, r.item_code) || isCustomizedLine(r.remark));
      const fromStock = bound
        ? Math.min(need, dedicatedReceivedByLine.get(r.id) ?? 0)
        : drawBucketStock(bucketStock, batchClaims.qtyByLine.get(r.id) ?? 0, need);
      need -= fromStock;

      let poNumber: string | null = null;
      let poEta: string | null = null;
      let poSupplierId: string | null = null;
      const queues = bound
        ? [dedicatedOpenByLine.get(r.id) ?? []]
        : [dedicatedOpenByLine.get(r.id) ?? [], poQueue];
      for (const queue of queues) {
        while (need > 0 && queue.length > 0) {
          const front = queue[0];
          if (!front) break;
          const take = Math.min(front.qtyLeft, need);
          if (poNumber == null) { poNumber = front.poNumber; poEta = front.eta; poSupplierId = front.supplierId; }
          front.qtyLeft -= take;
          need -= take;
          if (front.qtyLeft <= 0) queue.shift();
        }
      }

      if (whFilter && r.warehouse_id !== whFilter) continue;

      if (!isDatedLine(r)) {
        undatedLines += 1;
        undatedShortageUnits += need;
        if (!includeUndated) continue;
      }
      qtyNeeded += eff;

      const source: AllocSource = allocSourceOf(need, poNumber);
      const lineDelivery = deliveryOf(r);
      lines.push({
        soItemId: r.id,
        ...(r.productionMaterialId ? { productionMaterialId: r.productionMaterialId, productionOrderId: r.productionOrderId } : {}),
        soDocNo: r.doc_no,
        debtorName: customerOf(r),
        ...projectOf(r),
        plannedSupplier: plannedSupplierOf(r.id),
        customerState: stateOf(r),
        soDate: r.so?.so_date ?? null,
        deliveryDate: lineDelivery,
        processingDate: r.so?.processing_date ?? null,
        orderByDate: orderByOf(lineDelivery, prod?.category ?? null, whId, mainByCode.get(code)?.id ?? null, mainByCode.get(code)?.code ?? null),
        qty: eff,
        source,
        poNumber,
        poEta,
        shortageQty: need,
        stockQty: fromStock,
        poSupplierId: source === 'po' ? poSupplierId : null,
        poSupplierName: source === 'po' && poSupplierId ? (supplierNameById.get(poSupplierId) ?? null) : null,
      });
    }

    if (lines.length === 0) continue;

    const stock = stockByKey.get(k) ?? 0;
    const poOutstanding = poOutstandingByKey.get(k) ?? 0;
    const shortage = lines.reduce((acc, l) => acc + l.shortageQty, 0);
    const main = mainByCode.get(code);
    const shownWh = whFilter ?? whId;
    const wh = shownWh ? whById.get(shownWh) : null;
    skus.push({
      warehouseId: shownWh,
      warehouseCode: wh?.code ?? null,
      warehouseName: wh?.name ?? null,
      itemCode: code,
      variantKey: bucket.vkey,
      stockWhere: stockWhereOf(k),
      variantLabel: vlabel || null,
      description: prod?.name ?? rows[0]?.description ?? null,
      category: prod?.category ?? rows.map((r) => catFromGroup(r.item_group)).find((c) => c !== null) ?? null,
      qtyNeeded,
      stock,
      poOutstanding,
      shortage,
      mainSupplierCode: main?.code ?? null,
      mainSupplierName: main?.name ?? null,
      suppliers: suppliersByCode.get(code) ?? [],
      lines,
    });
  }

  const earliestOrderBy = (s: MrpSku): string | null =>
    s.lines.reduce<string | null>((min, l) => (l.orderByDate && (!min || l.orderByDate < min) ? l.orderByDate : min), null);
  skus.sort((a, b) => {
    if ((b.shortage > 0 ? 1 : 0) !== (a.shortage > 0 ? 1 : 0)) {
      return (b.shortage > 0 ? 1 : 0) - (a.shortage > 0 ? 1 : 0);
    }
    const byOrderBy = byDateAsc(earliestOrderBy(a), earliestOrderBy(b));
    if (byOrderBy !== 0) return byOrderBy;
    if (a.itemCode !== b.itemCode) return a.itemCode < b.itemCode ? -1 : 1;
    return (a.variantLabel ?? '') < (b.variantLabel ?? '') ? -1 : 1;
  });

  const sstr = (v: unknown): string => (v == null ? '' : String(v).trim());
  type SofaBucket = { whId: string | null; code: string; vkey: string; rows: DemandRow[] };
  const sofaByKey = new Map<string, SofaBucket>();
  for (const d of demand) {
    const sofaCat = prodByCode.get(d.item_code)?.category ?? catFromGroup(d.item_group);
    if (sofaCat !== 'SOFA') continue;
    const whId = d.warehouse_id ?? null;
    const vkey = variantKeyOf(d.item_group, d.variants);
    const k = composite(whId, d.item_code, vkey);
    const bucket = sofaByKey.get(k) ?? { whId, code: d.item_code, vkey, rows: [] };
    bucket.rows.push(d);
    sofaByKey.set(k, bucket);
  }

  const sofaSets: SofaSet[] = [];
  for (const [k, bucket] of sofaByKey.entries()) {
    const { whId, rows } = bucket;
    const wh = whId ? whById.get(whId) : null;
    rows.sort((a, b) => {
      const byDate = byDateAsc(deliveryOf(a), deliveryOf(b));
      if (byDate !== 0) return byDate;
      return (a.doc_no ?? '').localeCompare(b.doc_no ?? '');
    });
    const bucketStock = openBucketStock(stockByKey.get(k) ?? 0, batchClaims.qtyByBucket.get(k) ?? 0);
    const ownPo = poByKey.get(k) ?? [];
    const poQueue: PoSupply[] = ownPo.map((p) => ({ ...p })).sort((a, b) => byDateAsc(a.eta, b.eta));
    const boundSofa = boundCompany;

    for (const d of rows) {
      const v = (d.variants ?? {}) as Record<string, unknown>;
      const cells = Array.isArray(v.cells) ? (v.cells as Array<{ moduleId?: string }>) : [];
      const modules = cells.length > 0
        ? cells.map((c) => sstr(c.moduleId)).filter(Boolean)
        : [sstr(splitSofaCode(d.item_code).sizeCode)].filter(Boolean);
      const colour = [sstr(v.fabricCode), sstr(v.colorCode) || sstr(v.colourCode)].filter(Boolean).join(' ');
      const eff = effQtyOf(d);
      const prod = prodByCode.get(d.item_code);
      const setDelivery = deliveryOf(d);

      let need = eff;
      const fromStock = boundSofa
        ? Math.min(need, dedicatedReceivedByLine.get(d.id) ?? 0)
        : drawBucketStock(bucketStock, batchClaims.qtyByLine.get(d.id) ?? 0, need);
      need -= fromStock;
      let poNumber: string | null = null;
      let poEta: string | null = null;
      let poSupplierId: string | null = null;
      const queues = boundSofa
        ? [dedicatedOpenByLine.get(d.id) ?? []]
        : [dedicatedOpenByLine.get(d.id) ?? [], poQueue];
      for (const queue of queues) {
        while (need > 0 && queue.length > 0) {
          const front = queue[0];
          if (!front) break;
          const take = Math.min(front.qtyLeft, need);
          if (poNumber == null) { poNumber = front.poNumber; poEta = front.eta; poSupplierId = front.supplierId; }
          front.qtyLeft -= take;
          need -= take;
          if (front.qtyLeft <= 0) queue.shift();
        }
      }
      const ordered = eff - need;
      if (whFilter && d.warehouse_id !== whFilter) continue;

      if (!isDatedLine(d)) {
        undatedSofaSets += 1;
        undatedSofaShortageUnits += need;
        if (!includeUndated) continue;
      }

      sofaSets.push({
        variantKey: variantKeyOf(d.item_group, v),
        warehouseId: whId,
        warehouseCode: wh?.code ?? null,
        warehouseName: wh?.name ?? null,
        soItemId: d.id,
        soDocNo: d.doc_no,
        lineNo: d.line_no ?? null,
        createdAt: d.created_at ?? null,
        debtorName: customerOf(d),
        ...projectOf(d),
        plannedSupplier: plannedSupplierOf(d.id),
        customerState: stateOf(d),
        soDate: d.so?.so_date ?? null,
        deliveryDate: setDelivery,
        processingDate: d.so?.processing_date ?? null,
        orderByDate: orderByOf(setDelivery, prod?.category ?? null, whId, mainByCode.get(d.item_code)?.id ?? null, mainByCode.get(d.item_code)?.code ?? null),
        itemCode: d.item_code,
        description: prod?.name ?? d.description ?? null,
        variantLabel: buildVariantSummary(d.item_group, v) || null,
        modules,
        colour: colour || null,
        qty: eff,
        orderedQty: ordered,
        stockQty: fromStock,
        shortageQty: need,
        poNumber,
        poEta,
        poSupplierId,
        poSupplierName: poSupplierId ? (supplierNameById.get(poSupplierId) ?? null) : null,
        suppliers: suppliersByCode.get(d.item_code) ?? [],
      });
    }
  }
  sofaSets.sort((a, b) => {
    const sa = a.shortageQty > 0 ? 1 : 0;
    const sb = b.shortageQty > 0 ? 1 : 0;
    if (sa !== sb) return sb - sa;
    return byDateAsc(a.orderByDate, b.orderByDate);
  });

  return {
    asOf: new Date().toISOString(),
    categories: [...categorySet].sort(),
    warehouses: warehouses ?? [],
    skus,
    sofaSets,
    unmatchedCommitments,
    undated: {
      lines: undatedLines,
      shortageUnits: undatedShortageUnits,
      sofaSets: undatedSofaSets,
      sofaShortageUnits: undatedSofaShortageUnits,
      hidden: !includeUndated,
    },
    totals: {
      skuCount: skus.length,
      shortageSkuCount: skus.filter((s) => s.shortage > 0).length,
      shortageUnits: skus.reduce((acc, s) => acc + s.shortage, 0),
      sofaSetCount: sofaSets.length,
      sofaSetShortageCount: sofaSets.filter((s) => s.shortageQty > 0).length,
      unmatchedCommitmentUnits: unmatchedCommitments.reduce((acc, u) => acc + u.qty, 0),
    },
  };
}

export function mrpLineCoverage(result: MrpResult): Map<string, SoLineCoverage> {
  const map = new Map<string, SoLineCoverage>();
  for (const sku of result.skus) {
    for (const l of sku.lines) {
      map.set(l.soItemId, { source: l.source, po: l.poNumber, eta: l.poEta });
    }
  }
  for (const s of result.sofaSets) {
    const source: AllocSource = allocSourceCoveringPo(s.shortageQty, s.poNumber);
    map.set(s.soItemId, { source, po: s.poNumber, eta: s.poEta });
  }
  return map;
}

export type MrpStockClaim = { soDocNo: string; deliveryDate: string | null; qty: number };
export type MrpStockAssignment = {
  warehouseId: string | null;
  itemCode: string;
  variantKey: string;
  assigned: number;
  claims: MrpStockClaim[];
};

export function stockAssignmentKey(
  warehouseId: string | null,
  itemCode: string,
  variantKey: string,
): string {
  return `${warehouseId ?? WH_NONE}|${itemCode}|${variantKey}`;
}

export function mrpStockAssignment(result: MrpResult): Map<string, MrpStockAssignment> {
  const map = new Map<string, MrpStockAssignment>();
  const add = (
    warehouseId: string | null,
    itemCode: string,
    variantKey: string,
    stockQty: number,
    soDocNo: string,
    deliveryDate: string | null,
  ): void => {
    if (!(stockQty > 0) || !itemCode || !soDocNo) return;
    const key = stockAssignmentKey(warehouseId, itemCode, variantKey);
    const bucket = map.get(key)
      ?? { warehouseId, itemCode, variantKey, assigned: 0, claims: [] as MrpStockClaim[] };
    bucket.assigned += stockQty;
    const existing = bucket.claims.find((cl) => cl.soDocNo === soDocNo);
    if (existing) {
      existing.qty += stockQty;
      if (deliveryDate && (!existing.deliveryDate || deliveryDate < existing.deliveryDate)) {
        existing.deliveryDate = deliveryDate;
      }
    } else {
      bucket.claims.push({ soDocNo, deliveryDate, qty: stockQty });
    }
    map.set(key, bucket);
  };
  for (const sku of result.skus) {
    for (const l of sku.lines) {
      add(sku.warehouseId, sku.itemCode, sku.variantKey, l.stockQty, l.soDocNo, l.deliveryDate);
    }
  }
  for (const s of result.sofaSets) {
    add(s.warehouseId, s.itemCode, s.variantKey, s.stockQty, s.soDocNo, s.deliveryDate);
  }
  for (const bucket of map.values()) {
    bucket.claims.sort((a, b) => {
      if (a.deliveryDate === b.deliveryDate) return a.soDocNo.localeCompare(b.soDocNo);
      if (!a.deliveryDate) return 1;
      if (!b.deliveryDate) return -1;
      return a.deliveryDate < b.deliveryDate ? -1 : 1;
    });
  }
  return map;
}

export type PoCoverageAssignment = {
  soItemId: string;
  soDocNo: string;
  itemCode: string;
  variantLabel: string | null;
  deliveryDate: string | null;
  debtorName: string | null;
  warehouseName: string | null;
  qty: number;
};

export function mrpReverseCoverage(result: MrpResult): Map<string, PoCoverageAssignment[]> {
  const map = new Map<string, PoCoverageAssignment[]>();
  const push = (po: string | null, a: PoCoverageAssignment): void => {
    if (!po) return;
    const arr = map.get(po) ?? [];
    arr.push(a);
    map.set(po, arr);
  };
  for (const sku of result.skus) {
    for (const l of sku.lines) {
      if (l.source !== 'po' || !l.poNumber || l.productionMaterialId) continue;
      push(l.poNumber, {
        soItemId: l.soItemId,
        soDocNo: l.soDocNo,
        itemCode: sku.itemCode,
        variantLabel: sku.variantLabel,
        deliveryDate: l.deliveryDate,
        debtorName: l.debtorName,
        warehouseName: sku.warehouseName,
        qty: l.qty,
      });
    }
  }
  for (const s of result.sofaSets) {
    if (!s.poNumber) continue;
    push(s.poNumber, {
      soItemId: s.soItemId,
      soDocNo: s.soDocNo,
      itemCode: s.itemCode,
      variantLabel: s.variantLabel,
      deliveryDate: s.deliveryDate,
      debtorName: s.debtorName,
      warehouseName: s.warehouseName,
      qty: s.qty,
    });
  }
  return map;
}

const UNDATED_TRUE = new Set(['true', '1', 'yes', 'on']);
const UNDATED_FALSE = new Set(['false', '0', 'no', 'off']);

export class InvalidQueryFlag extends Error {
  constructor(readonly param: string, readonly value: string) {
    super(
      `${param}: "${value}" is not a boolean. Use one of ` +
      `${[...UNDATED_TRUE].join(' / ')} (on) or ${[...UNDATED_FALSE].join(' / ')} (off), ` +
      `or omit the parameter.`,
    );
    this.name = 'InvalidQueryFlag';
  }
}

export function parseIncludeUndated(raw: string | undefined): boolean {
  if (raw === undefined) return false;
  const v = raw.trim().toLowerCase();
  if (UNDATED_TRUE.has(v)) return true;
  if (UNDATED_FALSE.has(v)) return false;
  throw new InvalidQueryFlag('includeUndated', raw);
}

mrp.get('/', async (c) => {
  const sb = c.get('supabase');
  const category = c.req.query('category');
  const warehouseId = c.req.query('warehouseId');
  const catFilter = category && category !== 'all' ? category.toUpperCase() : null;
  const whFilter = warehouseId && warehouseId !== 'all' ? warehouseId : null;
  let includeUndated: boolean;
  try {
    includeUndated = parseIncludeUndated(c.req.query('includeUndated'));
  } catch (e) {
    return c.json({ error: 'bad_request', reason: e instanceof Error ? e.message : String(e) }, 400);
  }
  const companyId = activeCompanyId(c);
  try {
    const routeTimer = createStepTimer('route');
    const mrpTimer = createStepTimer('mrp');
    if (isDefaultMrpView(catFilter, whFilter, includeUndated)) {
      const snap = await readMrpSnapshot(sb, companyId);
      routeTimer.lap('snapshot-read');
      if (snap && Date.now() - Date.parse(snap.computedAt) < MRP_SNAPSHOT_FRESH_MS) {
        routeTimer.lap('snapshot-served');
        c.header('Server-Timing', serverTimingHeader(routeTimer));
        return c.json({ ...snap.result, computedAt: snap.computedAt, stored: true });
      }
      if (companyId != null) {
        const leadBuffers = await loadLeadBuffers(c.env.DB);
        routeTimer.lap('lead-buffers');
        const fresh = await refreshMrpSnapshot(sb, companyId, leadBuffers, new Date().toISOString(), mrpTimer);
        routeTimer.lap('snapshot-refresh');
        c.header('Server-Timing', serverTimingHeader(routeTimer, mrpTimer));
        return c.json({ ...fresh.result, computedAt: fresh.computedAt, stored: true });
      }
    }
    const leadBuffers = await loadLeadBuffers(c.env.DB);
    routeTimer.lap('lead-buffers');
    const result = await computeMrp(sb, { catFilter, whFilter, includeUndated, companyId, leadBuffers, withCategories: true, stepTimer: mrpTimer });
    routeTimer.lap('compute');
    c.header('Server-Timing', serverTimingHeader(routeTimer, mrpTimer));
    return c.json({ ...result, computedAt: new Date().toISOString(), stored: false });
  } catch (e) {
    return c.json({ error: 'load_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
  }
});

const MRP_SNAPSHOT_FRESH_MS = 60 * 1000;

mrp.post('/line-warehouse', async (c) => {
  const sb = c.get('supabase');
  const companyId = activeCompanyId(c);
  if (companyId == null) return c.json({ error: 'no_company' }, 400);
  const b = (await c.req.json().catch(() => null)) as { lineId?: string; warehouseId?: string; productionMaterial?: boolean } | null;
  if (!b?.lineId || !b.warehouseId) return c.json({ error: 'validation', message: 'Pick a warehouse.' }, 400);
  const { data: wh } = await sb.from('warehouses').select('id, code').eq('id', b.warehouseId).eq('company_id', companyId).maybeSingle();
  if (!wh) return c.json({ error: 'validation', message: 'That warehouse is not in this company.' }, 400);
  const onPo = sb.from('purchase_order_items').select('id, po:purchase_orders!inner (status)').neq('po.status', 'CANCELLED').limit(1);
  if (b.productionMaterial) {
    const { data: m } = await sb.from('production_order_materials').select('production_order_id, company_id').eq('id', b.lineId).eq('company_id', companyId).maybeSingle();
    if (!m) return c.json({ error: 'not_found', message: 'That material is no longer on its production order.' }, 404);
    const { data: used } = await onPo.eq('production_material_id', b.lineId);
    if ((used ?? []).length > 0) return c.json({ error: 'on_po', message: 'This material is already on a PO, so the PO says where it goes.' }, 409);
    const { error } = await saveMaterialWarehouse(sb, b.lineId, b.warehouseId, companyId);
    if (error) return c.json({ error: 'save_failed', message: error.message }, 500);
    return c.json({ ok: true });
  }
  const { data: line } = await sb.from('mfg_sales_order_items').select('id, doc_no, item_code, warehouse_id').eq('id', b.lineId).eq('company_id', companyId).maybeSingle();
  if (!line) return c.json({ error: 'not_found', message: 'That line is no longer on its order.' }, 404);
  const { data: used } = await onPo.eq('so_item_id', b.lineId);
  if ((used ?? []).length > 0) return c.json({ error: 'on_po', message: 'This line is already on a PO, so the PO says where it goes.' }, 409);
  const row = line as { id: string; doc_no: string; item_code: string; warehouse_id: string | null };
  const { error } = await sb.from('mfg_sales_order_items').update({ warehouse_id: b.warehouseId }).eq('id', row.id);
  if (error) return c.json({ error: 'save_failed', message: error.message }, 500);
  await recordSoAudit(sb, {
    docNo: row.doc_no, action: 'UPDATE', source: 'mrp', note: `${row.item_code}: warehouse changed on MRP to ${(wh as { code: string }).code}`,
    fieldChanges: [{ field: 'warehouse_id', from: row.warehouse_id, to: b.warehouseId }],
  });
  return c.json({ ok: true });
});

mrp.post('/regenerate', async (c) => {
  const sb = c.get('supabase');
  const companyId = activeCompanyId(c);
  if (companyId == null) return c.json({ error: 'no_company' }, 400);
  try {
    const { result, computedAt } = await refreshMrpSnapshot(
      sb, companyId, await loadLeadBuffers(c.env.DB), new Date().toISOString(),
    );
    return c.json({ ...result, computedAt, stored: true });
  } catch (e) {
    return c.json({ error: 'regenerate_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
  }
});
