import { preferredTripOfStops } from '../lib/trip-stop-pick';
import { lineDiscountShare } from '../shared/line-discount-share';
import { Hono } from 'hono';
import { propagateDoCrewToTrip } from '../lib/trip-crew-sync';
import type { Context } from 'hono';
import { normalizePhone } from '../shared/phone';
import { firstHeldSo, firstUndeliverableSo, heldSoBehindLines, soNotDeliverableResponse, soOnHoldResponse } from '../lib/source-document-gates';
import { HOLD_COLUMNS, isDocumentHeld } from '../lib/document-hold';
import { mountHoldRoute } from './document-hold-routes';
import { DO_STATUS_BUCKETS } from '../lib/do-status-buckets';
import {
  DO_SHIPPED_STATES, DO_STOCK_OUT_STATES, DO_PRESHIP_STATES, doCountsAsDelivered,
  DO_STATUSES as SHARED_DO_STATUSES, CONFIRM_HOP_STATES,
} from '../shared/do-shipped-states';
import { buildVariantSummary } from '../shared';
import { orderSofaModuleRowsWithinBuilds, sortSoLinesByGroupRank } from '../shared/so-line-display';
import { supabaseAuth } from '../middleware/auth';
import { statusCapabilityRefusal, POD_STATES } from '../lib/do-status-capability';
import { resolveDeliveryScope, scopeMatchesAssignment } from '../lib/deliveryScope';
import { resolveCrewSeats } from '../lib/crew-seats';
import { fetchDoCrewAssignment, doPodPhotoHandler, productionProofKeys } from './delivery-pod-context';
import { startTripIfPlanned } from './delivery-job-progress';
import { claimPodPhotos } from '../lib/pod-photo-claim';
import { revertDeliveryOrderHandler } from './delivery-order-revert';
import type { Env, Variables } from '../env';
import { writeMovements, defaultWarehouseId } from '../lib/inventory-movements';
import { dateOrNull, coerceEmptyDates, normalizeEventDay } from '../lib/date-coerce';
import { allocateAcrossBuckets } from '../lib/bucket-cost-allocation';
import { doCancelDbRefusal, doHasDownstream } from '../lib/downstream-lock';
import { claimedSoItemIdsOnDo, fillMissingSoItemIds } from '../lib/derive-do-so-item-id';
import { DO_AUDIT_FIELDS, DO_AUDIT_SELECT, DO_LINE_AUDIT_FIELDS, DO_IDENTITY_LABELS } from '../lib/do-audit-fields';
import { identityLockedRefusal } from '../shared/header-inherited-lock'; import { doLockedHeaderChanges, DO_HEADER_OPEN_DESCRIPTION } from '../shared/do-header-lock';
import { enqueueConvert, recordParentlessCreate, enqueueCancel, enqueueEdit, retiredLineOf, type AcRetiredLine, type AcEnqueueOutcome } from '../lib/autocount-outbox';

async function queueAcDoEdit(c: any, id: string, retire: AcRetiredLine[] = [], newLineIds: string[] = []): Promise<void> {  // newLineIds: docs/bugs/0588
  await enqueueEdit(c.get('supabase'), {
    companyId: activeCompanyId(c),
    docType: 'DO',
    docId: id,
    retire, newLineIds,
    createdBy: c.get('houzsUser')?.id ?? null,
  });
}
import { reconcileUncostedAfterIn } from '../lib/oversell-retrocost';
import { computeVariantKey, isServiceLine, effectiveSoDelivery, type VariantAttrs } from '../shared';
import { loadIncomingLines, subtractOutstanding, allocateExpectedBatches } from '../lib/do-live-allocator';
import { loadCommittedShipments } from '../lib/committed-shipments';
import { syncSoDeliveredFromDo } from '../lib/so-delivery-sync';
import { findOverDeliveredSoItems, findOverDeliveredUnlinkedItems } from '../lib/do-over-delivery';
import { findUnlinkedSoLines, unlinkedSoLinesResponse, itemCodeKey } from '../lib/do-unlinked-so-lines';
import { findNotReadySoLines, itemsNotReadyResponse } from '../lib/do-not-ready-lines';
import { unlinkedScanRefusal } from '../lib/unlinked-line-edit-guard';
import { maybeSendDeliveryOrderEmail } from '../lib/do-email';
import { warehouseLabel } from '../lib/warehouse-label';
import { todayMyt } from '../lib/my-time';
import { paginateAll, chunkIn } from '../lib/paginate-all';
import { netDeliveredBySoItem, readLinkedDoLinesBySoDoc, readReturnedBySoItem, readUnlinkedDoLines } from '../lib/do-unlinked-coverage';
import { eager } from '../lib/concurrency';
import { measureStep, type StepTimer } from '../lib/step-timer';
import { buildDoListRows } from '../lib/do-list-rows';
import { attachDoLines } from '../lib/do-list-lines';
import {
  resolveDoLineSources,
  resolveDoLineSourcePosImpl,
  resolveDoSourcePosForDosImpl,
  soLineShippedSourcePosImpl,
} from '../lib/source-po-trace';
export { soLineShippedSources, resolveDoSources } from '../lib/source-po-trace';
import { DO_LIST_TYPES, filterDoList, fromDoList, orderDoList, readDoListParams } from '../lib/do-list-read';
import { readStatusCounts } from '../lib/status-counts';
import { resolveSalesScopeIds, salesDocOutOfScope } from '../lib/salesScope';
import { enrichLinesWithFabricSupplierCode } from '../lib/fabric-supplier-code';
import { scopeToCompany, scopeToAllowedCompanies, activeCompanyId, stampCompany, companyDocPrefix, docPrefixForCode, companyCodeMap,
  isCrossCompanySource, crossCompanyConversionBlocked,
  requireActiveCompanyId, scopeToCompanyId, scopeToCompanyIdOrOpen, NOT_THIS_COMPANY } from '../lib/companyScope';
import { DELIVERY_ORDER_DOC, resolveDocId } from '../lib/doc-ref';
import { stampSoRefsCamel } from '../lib/so-ref-lookup';
import type { getSupabaseService } from '../../db/supabase';
import { SO_CONVERT_HEADER, soHeaderToDoSource, missingSourceFields } from '../lib/so-to-do-fields';
import { canViewAllSales, canViewScmFinance } from '../lib/houzs-perms';
import { SO_ITEM_FINANCE_KEYS } from '../lib/finance-keys';
import { freezeShipCost } from '../lib/fulfillment-costing';
import { validateItemCodes, unknownItemCodeResponse, unknownProductCodeRefusal } from '../lib/validate-item-codes';
import { resolveItemGroups } from '../lib/sku-category';
import { buildDoItemRow as buildItemRow, loadCarriedSoLinePhotos, carriedPhotoUrls } from '../lib/do-item-row';
import { isSoLineOverDelivered, soRemainingByItemId } from '../lib/so-remaining-by-item';
import { DEADLOCK_RETRY, isDeadlock } from '../lib/qty-cap';
import { lineLinkItemMismatch, assertLinkedLineItemsMatch } from '../lib/line-link-item-identity';
import { checkStockAvailability, shortStockResponse, shortStockStops, stockCheckableLines, uncoveredStockCheckLines, type StockShortage } from '../lib/check-stock-availability';
import { HARD_BOUND_COMPANY_ID } from '../lib/so-stock-allocation';
import { loadUnitBoundCodes, NO_UNIT_BOUND_CODES } from '../lib/unit-bound-sku';
import { customerGoodsCodes, deliveredPatch, doBrandingFromLines, renovationDoSiteFields } from '../lib/renovation-flow-rules';
import { findSofaLinesWithoutCompleteBatch, sofaNoCompleteBatchResponse, findIncompleteSofaSets, sofaIncompleteSetResponse, detectSofaSoItemIds } from '../lib/sofa-batch-guard';
import { resolveExpectedBatchBySoItem, buildDropshipOffenders } from '../lib/dropship-batch';
import {
  planShipCommitments,
  planSofaSetPoConflicts,
  type ShipLineFact,
  type SofaSetPoConflict,
} from '../lib/ship-commitment';
import { loadSofaBatchStock, sofaStockKey } from '../lib/sofa-set-coverage';
import { buildDoReversalRows } from '../lib/do-reversal';
import { resolveDoLineWarehouses } from '../lib/do-line-warehouses';
import { isOnSiteWarehouse } from '../lib/non-selling-warehouse';
import { isMigratedNoStock } from '../lib/migrated-no-stock';
import { currentDocNoByKey, type CurrentEvent } from '../lib/current-doc';
import { mintMonthlyDocNo, insertWithDocNoRetry } from '../lib/doc-no';
import { recordSoAudit, type FieldChange } from '../lib/so-audit';
import { advanceSoGeneration } from '../lib/so-generation';
import { recordEntityAudit, diffFields, compactChanges, fieldChange } from '../lib/entity-audit';
import { markIdempotencyNoWrite } from '../../middleware/idempotency';
import { pgrestIn } from '../lib/pgrest-in-list';
import { withSoRefDocNos } from '../lib/so-ref-search';
import { dbWriteFailure } from '../lib/pg-rule-error';
import { readDistinctCustomerNames } from '../lib/customer-names';
import { DOC_BATCH, MAX_ROUNDS, parseDeliverablePageQuery, readCandidateDocs, takeWholeOrders } from '../lib/deliverable-so-page';
import { addUp } from '../lib/onsite-twin-rules';
import { onSiteLinesWithNothingComing, orderedSoItemIds } from '../lib/renovation-onsite-po-cover';

export const deliveryOrdersMfg = new Hono<{ Bindings: Env; Variables: Variables }>();
deliveryOrdersMfg.use('*', supabaseAuth);


async function recordDoCreate(
  sb: Variables['supabase'],
  actor: Variables['houzsUser'],
  fallbackCompanyId: number | null | undefined,
  doId: string,
  lineCount: number,
  note?: string,
): Promise<void> {
  let row: Record<string, unknown> | null = null;
  try {
    const { data } = await sb.from('delivery_orders')
      .select('id, do_number, status, company_id, so_doc_no, debtor_code, debtor_name, ' +
        'do_date, customer_delivery_date, expected_delivery_at, currency, salesperson_id, ' +
        'driver_id, driver_name, vehicle, local_total_sen')
      .eq('id', doId).maybeSingle();
    row = (data ?? null) as Record<string, unknown> | null;
  } catch { /* best-effort */ }
  if (!row) return;
  await recordEntityAudit(sb, {
    entityType: 'DELIVERY_ORDER',
    entityId: doId,
    entityDocNo: (row.do_number as string | null) ?? null,
    action: 'CREATE',
    actor,
    companyId: (row.company_id as number | null) ?? fallbackCompanyId,
    statusSnapshot: (row.status as string | null) ?? null,
    note,
    fieldChanges: compactChanges([
      fieldChange('status', null, row.status ?? null),
      fieldChange('soDocNo', null, row.so_doc_no ?? null),
      fieldChange('debtorCode', null, row.debtor_code ?? null),
      fieldChange('debtorName', null, row.debtor_name ?? null),
      fieldChange('doDate', null, row.do_date ?? null),
      fieldChange('customerDeliveryDate', null, row.customer_delivery_date ?? null),
      fieldChange('expectedDeliveryAt', null, row.expected_delivery_at ?? null),
      fieldChange('currency', null, row.currency ?? null),
      fieldChange('salespersonId', null, row.salesperson_id ?? null),
      fieldChange('driverId', null, row.driver_id ?? null),
      fieldChange('driverName', null, row.driver_name ?? null),
      fieldChange('vehicle', null, row.vehicle ?? null),
      fieldChange('localTotalSen', null, row.local_total_sen ?? null),
      fieldChange('lineCount', null, lineCount),
    ]),
  });
}

async function loadDoAuditMeta(
  sb: Variables['supabase'],
  doId: string,
): Promise<{ docNo: string | null; companyId: number | null; status: string | null }> {
  try {
    const { data } = await sb.from('delivery_orders')
      .select('do_number, company_id, status').eq('id', doId).maybeSingle();
    const row = (data ?? null) as { do_number?: string | null; company_id?: number | null; status?: string | null } | null;
    return { docNo: row?.do_number ?? null, companyId: row?.company_id ?? null, status: row?.status ?? null };
  } catch {
    return { docNo: null, companyId: null, status: null };
  }
}

const HC_SUBSTATUS_VALUES = [
  'Pending Pickup', 'Done Shipout', 'Arrives EM Warehouse',
  'Done Delivered', 'Confirm', 'House Not Ready', 'Request Hold',
] as const;

async function prepareSoAmendMirrorAudit(
  sb: Variables['supabase'],
  soDocNo: string,
  mirror: Record<string, unknown>,
  actor: { id: string | null; name: string | null },
  viaLabel: string,
): Promise<() => Promise<void>> {
  let before: Record<string, unknown> = {};
  try {
    const { data } = await sb.from('mfg_sales_orders')
      .select('amend_date_from_customer, amended_delivery_date, amend_reason, status')
      .eq('doc_no', soDocNo).maybeSingle();
    before = (data ?? {}) as Record<string, unknown>;
  } catch { /* best-effort — diff will show only the new values */ }
  return async () => {
    const CAMEL: Array<[camel: string, snake: string]> = [
      ['amendDateFromCustomer', 'amend_date_from_customer'],
      ['amendedDeliveryDate',   'amended_delivery_date'],
      ['amendReason',           'amend_reason'],
    ];
    const fieldChanges: FieldChange[] = [];
    for (const [camel, snake] of CAMEL) {
      if (!(snake in mirror)) continue;
      const from = before[snake] ?? null;
      const to = mirror[snake] ?? null;
      if (String(from ?? '') !== String(to ?? '')) fieldChanges.push({ field: camel, from, to });
    }
    if (fieldChanges.length === 0) return;
    await recordSoAudit(sb, {
      docNo: soDocNo,
      action: 'UPDATE_DETAILS',
      actorId: actor.id,
      actorName: actor.name,
      fieldChanges,
      statusSnapshot: (before as { status?: string }).status ?? null,
      source: 'delivery-order',
      note: `Delivery amendment mirrored from ${viaLabel}`,
    });
  };
}

const HEADER =
  'id, do_number, so_doc_no, debtor_code, debtor_name, do_date, expected_delivery_at, ' +
  'customer_delivery_date, customer_delivered_date, delivery_state, signed_at, delivered_at, dispatched_at, ' +
  'driver_id, driver_name, vehicle, m3_total_milli, ' +
  'address1, address2, city, state, postcode, phone, ' +
  'salesperson_id, agent, email, customer_type, building_type, branding, venue, venue_id, ref, ' +
  'customer_so_no, po_doc_no, sales_location, customer_state, customer_country, note, ' +
  'emergency_contact_name, emergency_contact_phone, emergency_contact_relationship, ' +
  'mattress_sofa_sen, bedframe_sen, accessories_sen, others_sen, service_sen, ' +
  'mattress_sofa_cost_sen, bedframe_cost_sen, accessories_cost_sen, others_cost_sen, service_cost_sen, ' +
  'local_total_sen, total_cost_sen, total_margin_sen, margin_pct_basis, line_count, ' +
  'currency, warehouse_id, is_dropship, pod_received_by, ' +
  'arrives_em_warehouse_date, ' +
  'pod_r2_key, pod_photo_keys, signature_data, departure_at, arrival_at, pod_lat, pod_lng, status, notes, created_at, created_by, updated_at, ' +
  HOLD_COLUMNS;
export const DO_LIST_HEADER = HEADER;

/* FINANCE-GATED header keys — cost / margin / per-category revenue+cost
   subtotals. All are in HEADER (so they travel in the DO list payload) but must
   reach ONLY a finance-viewer (lib/houzs-perms.canViewScmFinance). Stripped from
   every row for a non-finance caller. The DO total shown to everyone
   (local_total_sen) is deliberately NOT listed here. */
const DO_FINANCE_KEYS = [
  'mattress_sofa_sen', 'bedframe_sen', 'accessories_sen', 'others_sen', 'service_sen',
  'mattress_sofa_cost_sen', 'bedframe_cost_sen', 'accessories_cost_sen', 'others_cost_sen', 'service_cost_sen',
  'total_cost_sen', 'total_margin_sen', 'margin_pct_basis',
] as const;

export const DO_LIST_ROW_DEPS = {
  computeDoLifecycle: (sb: unknown, ids: string[]) => computeDoLifecycle(sb, ids),
  financeKeys: DO_FINANCE_KEYS as readonly string[],
};

const ITEM =
  'id, delivery_order_id, so_item_id, item_code, item_group, description, description2, ' +
  'uom, qty, m3_milli, unit_price_sen, discount_sen, line_total_sen, ' +
  'photo_urls, ' +
  'unit_cost_sen, line_cost_sen, line_margin_sen, variants, notes, ' +
  'line_delivery_date, line_delivery_date_overridden, rack_id, created_at, ' +
  'committed_po_batch_no, ac_substituted';

const crewSnapshotCols =
  'id, do_id, driver_1_id, driver_2_id, helper_1_id, helper_2_id, lorry_id, ' +
  'driver_1_name, driver_1_ic, driver_1_contact, driver_2_name, driver_2_ic, driver_2_contact, ' +
  'helper_1_name, helper_1_contact, helper_2_name, helper_2_contact, lorry_plate, ' +
  'assigned_at, assigned_by, updated_at';

const SHIPPED_STATES: string[] = [...DO_SHIPPED_STATES];

/* ── DO status vocabulary + legal-transition guard (audit gap #4) ──────────────
   The full set of raw delivery_orders.status values (union of DO_STATUS_BUCKETS +
   SHIPPED_STATES + the create paths). The PATCH /:id/status handler historically
   wrote body.status VERBATIM (only the CANCELLED edge was guarded), so a caller
   could post an unknown value, or fall a shipped DO back to a pre-ship status —
   e.g. DELIVERED→DRAFT — which leaves the stock OUT movement standing (a plain
   status write never reverses it) while the DO reads un-shipped. */
const DO_STATUSES = new Set<string>(SHARED_DO_STATUSES);
const DO_PRESHIP_STATUSES = new Set<string>(DO_PRESHIP_STATES);
const DO_STOCK_OUT_STATUSES = new Set<string>(DO_STOCK_OUT_STATES);

const nextNum = async (sb: any, c: any, prefixOverride?: string): Promise<string> => {
  const d = new Date();
  const yymm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const p = prefixOverride ?? companyDocPrefix(c);
  return mintMonthlyDocNo(sb, 'delivery_orders', 'do_number', `${p}DO-${yymm}`);
};

/* Re-derive the DO header's per-category revenue/cost totals + grand total
   from its line items. Mirrors the SO recomputeTotals plain per-category
   rollup (NO sofa-combo cost spread — DO lines arrive already costed). Called
   after every item mutation.

   Fails CLOSED and never throws (2026-07-17) — same contract as the SO's
   recomputeTotals (mfg-sales-orders.ts), which carries the full rationale: a
   read it cannot vouch for must not become a written total, and it aborts by
   LOGGING because this roll-up only runs AFTER its triggering line write has
   committed (a throw becomes a 500 the client retries into a duplicate line).
   See BUG-HISTORY 2026-07-17 (fix/zeroing-twins). */
async function recomputeTotals(sb: any, deliveryOrderId: string) {
  const { data: items, error: itemsErr } = await sb.from('delivery_order_items')
    .select('item_code, item_group, line_total_sen, line_cost_sen')
    .eq('delivery_order_id', deliveryOrderId);
  /* A failed READ is not an empty DO, and `?? []` cannot tell them apart — it
     folded a transient blip into a ZERO header on a DO whose lines were intact,
     which then propagates: the Sales Invoice copies its costs from the DO. The
     ERROR is the signal, never the emptiness: a genuinely empty DO resolves
     error === null with data === [] and MUST still fall through to zero. */
  if (itemsErr) {
    /* eslint-disable-next-line no-console */
    console.error('[do-recompute] item read failed — header left unchanged:', deliveryOrderId, itemsErr.message);
    return;
  }
  let mattressSofa = 0, bedframe = 0, accessories = 0, others = 0, service = 0, total = 0, totalCost = 0;
  let mattressSofaCost = 0, bedframeCost = 0, accessoriesCost = 0, othersCost = 0, serviceCost = 0;
  for (const it of (items ?? []) as Array<{ item_code: string | null; item_group: string | null; line_total_sen: number | null; line_cost_sen: number | null }>) {
    const lineTotal = Number(it.line_total_sen ?? 0);
    const lineCost  = Number(it.line_cost_sen ?? 0);
    total += lineTotal;
    totalCost += lineCost;
    const g = (it.item_group ?? '').toLowerCase();
    if (isServiceLine({ itemGroup: g, itemCode: it.item_code })) { service += lineTotal; serviceCost += lineCost; }
    else if (g.includes('mattress') || g.includes('sofa')) { mattressSofa += lineTotal; mattressSofaCost += lineCost; }
    else if (g.includes('bedframe')) { bedframe += lineTotal; bedframeCost += lineCost; }
    else if (g.includes('accessor')) { accessories += lineTotal; accessoriesCost += lineCost; }
    else { others += lineTotal; othersCost += lineCost; }
  }
  const margin = total - totalCost;
  const { error: updErr } = await sb.from('delivery_orders').update({
    mattress_sofa_sen: mattressSofa,
    bedframe_sen: bedframe,
    accessories_sen: accessories,
    others_sen: others,
    service_sen: service,
    mattress_sofa_cost_sen: mattressSofaCost,
    bedframe_cost_sen: bedframeCost,
    accessories_cost_sen: accessoriesCost,
    others_cost_sen: othersCost,
    service_cost_sen: serviceCost,
    local_total_sen: total,
    total_cost_sen: totalCost,
    total_margin_sen: margin,
    margin_pct_basis: total > 0 ? Math.round((margin / total) * 10000) : 0,
    line_count: (items ?? []).length,
    updated_at: new Date().toISOString(),
  }).eq('id', deliveryOrderId);
  if (updErr) {
    /* eslint-disable-next-line no-console */
    console.error('[do-recompute] header update failed — totals left STALE:', deliveryOrderId, updErr.message);
  }
}

type ShipCandidateLine = {
  lineRef: string;
  soItemId: string | null;
  itemCode: string;
  itemGroup: string | null;
  variantKey: string;
  qty: number;
  priorShippedQty?: number;
  priorBatchNo?: string | null;
};

type ShipBinding = {
  itemCode: string;
  poNumber: string;
  eta: string | null;
  strictBatch: boolean;
  variantKey: string;
};

type ShipCommitmentPlan = {
  bindings: Map<string, ShipBinding>;
  setConflicts: SofaSetPoConflict[];
};

const NO_COMMITMENTS: ShipCommitmentPlan = { bindings: new Map(), setConflicts: [] };

async function resolveShipCommitments(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  lines: ShipCandidateLine[],
  warehouseId: string | null,
  shortages: StockShortage[],
  companyId: number | null,
  auditCtx?: { doId?: string | null; doNumber?: string | null },
): Promise<ShipCommitmentPlan> {
  const out = new Map<string, ShipBinding>();
  const linked = lines.filter((l) => l.soItemId && Number(l.qty) > 0);
  if (linked.length === 0) return { bindings: out, setConflicts: [] };
  try {
    const soItemIds = [...new Set(linked.map((l) => l.soItemId as string))];

    const storedProvenancePromise: Promise<Map<string, { poNumber: string | null; eta: string | null }>> =
      resolveExpectedBatchBySoItem(sb, soItemIds, { onMultiPo: 'block' }).catch((e: unknown) => {
        /* eslint-disable-next-line no-console */
        console.error('[bind-shadow] stored-link provenance read failed (evidence only):', e);
        return new Map();
      });

    const [sofaIds, allocRes] = await Promise.all([
      detectSofaSoItemIds(sb, linked.map((l) => ({
        itemCode: l.itemCode, itemGroup: l.itemGroup, soItemId: l.soItemId,
      })), companyId),
      sb.from('mfg_sales_order_items')
        .select('id, doc_no, allocated_batch_no, line_delivery_date, so:mfg_sales_orders ( customer_delivery_date )')
        .in('id', soItemIds),
    ]);
    const soRows = ((allocRes as {
      data?: Array<{
        id: string; doc_no: string | null; allocated_batch_no: string | null;
        line_delivery_date: string | null; so: { customer_delivery_date: string | null } | null;
      }>;
    }).data ?? []);
    const allocated = new Map<string, string | null>(soRows.map((r) => [r.id, r.allocated_batch_no ?? null]));
    const docNoBySoItem = new Map<string, string | null>(soRows.map((r) => [r.id, r.doc_no ?? null]));
    const demandDateBySoItem = new Map<string, string | null>(
      soRows.map((r) => [r.id, r.line_delivery_date ?? r.so?.customer_delivery_date ?? null]),
    );

    const codes = [...new Set(linked.map((l) => l.itemCode))];
    const incoming = await loadIncomingLines(sb, codes, warehouseId);
    /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    const scoped = <Q>(q: Q): Q =>
      companyId != null ? (q as unknown as { eq(c: string, v: unknown): Q }).eq('company_id', companyId) : q;
    const committed = await loadCommittedShipments(
      sb, scoped, [...new Set(incoming.map((l) => l.poNumber))],
    );
    const pool = subtractOutstanding(incoming, committed.values());
    const picks = allocateExpectedBatches(pool, linked.map((l) => ({
      lineRef: l.lineRef,
      itemCode: l.itemCode,
      variantKey: l.variantKey,
      shipQty: Number(l.qty),
      isSofa: !!l.soItemId && sofaIds.has(l.soItemId),
      soDocNo: l.soItemId ? (docNoBySoItem.get(l.soItemId) ?? null) : null,
      allocatedBatchNo: l.soItemId ? (allocated.get(l.soItemId) ?? null) : null,
      deliveryDate: l.soItemId ? (demandDateBySoItem.get(l.soItemId) ?? null) : null,
    })));

    const availableByBucket = new Map<string, number>();
    for (const s of shortages) availableByBucket.set(`${s.itemCode}::${s.variantKey}`, s.available);

    const facts: ShipLineFact[] = linked.map((l) => ({
      lineRef: l.lineRef,
      soItemId: l.soItemId,
      itemCode: l.itemCode,
      variantKey: l.variantKey,
      warehouseId,
      isSofa: !!l.soItemId && sofaIds.has(l.soItemId),
      allocatedBatchNo: allocated.get(l.soItemId as string) ?? null,
      expectedBatchNo: picks.get(l.lineRef)?.poNumber ?? null,
      availableQty: availableByBucket.get(`${l.itemCode}::${l.variantKey}`) ?? Number(l.qty),
      shipQty: Number(l.qty),
      priorShippedQty: l.priorShippedQty ?? 0,
      priorBatchNo: l.priorBatchNo ?? null,
    }));

    const decisions = planShipCommitments(facts);
    const variantByRef = new Map(linked.map((l) => [l.lineRef, l.variantKey]));
    for (const d of decisions) {
      if (!d.bind || !d.batchNo) continue;
      out.set(d.lineRef, {
        itemCode: d.itemCode,
        poNumber: d.batchNo,
        eta: picks.get(d.lineRef)?.eta ?? null,
        strictBatch: d.strictBatch,
        variantKey: variantByRef.get(d.lineRef) ?? '',
      });
    }

    try {
      const stored = await storedProvenancePromise;
      const divergences: Array<{ itemCode: string; variantKey: string; stored: string | null; allocator: string | null; eta: string | null }> = [];
      for (const f of facts) {
        const storedPo = (f.soItemId ? stored.get(f.soItemId)?.poNumber : null) ?? null;
        if (storedPo !== (f.expectedBatchNo ?? null)) {
          divergences.push({
            itemCode: f.itemCode,
            variantKey: f.variantKey,
            stored: storedPo,
            allocator: f.expectedBatchNo ?? null,
            eta: picks.get(f.lineRef)?.eta ?? null,
          });
          /* eslint-disable-next-line no-console */
          console.info(`[bind-shadow] ${f.itemCode} [${f.variantKey}] stored=${storedPo ?? '—'} allocator=${f.expectedBatchNo ?? '—'} — divergence logged; the ALLOCATOR binds, the stored link is provenance`);
        }
      }
      const setPicks: Array<{ docNo: string; poNumber: string }> = [];
      {
        const seen = new Set<string>();
        for (const l of linked) {
          if (!(l.soItemId && sofaIds.has(l.soItemId))) continue;
          const docNo = docNoBySoItem.get(l.soItemId) ?? null;
          const pick = picks.get(l.lineRef);
          if (!docNo || !pick || seen.has(docNo)) continue;
          seen.add(docNo);
          setPicks.push({ docNo, poNumber: pick.poNumber });
          /* eslint-disable-next-line no-console */
          console.info(`[bind-shadow] sofa set ${docNo}: allocator whole-set pick = ${pick.poNumber}${pick.eta ? ` (eta ${pick.eta})` : ''}`);
        }
      }

      try {
        const entityId = auditCtx?.doId ?? 'pre-create';
        const entityDocNo = auditCtx?.doNumber ?? null;
        for (const d of divergences) {
          await recordEntityAudit(sb, {
            entityType: 'DELIVERY_ORDER',
            entityId,
            entityDocNo,
            action: 'BIND_SHADOW',
            companyId: companyId ?? null,
            statusSnapshot: 'DIVERGENCE',
            source: 'bind-shadow',
            fieldChanges: [{ field: `${d.itemCode} [${d.variantKey}]`, from: d.stored, to: d.allocator }],
            note:
              `[bind-shadow] ${d.itemCode} [${d.variantKey}] stored=${d.stored ?? 'none'} ` +
              `allocator=${d.allocator ?? 'none'}${d.eta ? ` (eta ${d.eta})` : ''} — the allocator binds; the stored link is provenance.`,
          });
        }
        await recordEntityAudit(sb, {
          entityType: 'DELIVERY_ORDER',
          entityId,
          entityDocNo,
          action: 'BIND_SHADOW',
          companyId: companyId ?? null,
          statusSnapshot: 'SUMMARY',
          source: 'bind-shadow',
          fieldChanges: [
            { field: 'lines_compared', from: null, to: facts.length },
            { field: 'diverged', from: null, to: divergences.length },
            ...setPicks.map((s) => ({ field: `sofa_set ${s.docNo}`, from: null, to: s.poNumber })),
          ],
          note:
            `[bind-shadow] compared ${facts.length} line(s): ${divergences.length} divergence(s)` +
            (setPicks.length > 0
              ? `; sofa whole-set pick(s): ${setPicks.map((s) => `${s.docNo} -> ${s.poNumber}`).join(', ')}`
              : '') +
            `.`,
        });
      } catch (e) {
        /* eslint-disable-next-line no-console */
        console.error('[bind-shadow] evidence persist failed (evidence only, shipping unaffected):', e);
      }
    } catch (e) {
      /* eslint-disable-next-line no-console */
      console.error('[bind-shadow] failed (evidence only, shipping unaffected):', e);
    }

    const byRef = new Map(decisions.map((d) => [d.lineRef, d]));
    const setConflicts = planSofaSetPoConflicts(linked.map((l) => ({
      lineRef: l.lineRef,
      soDocNo: l.soItemId ? (docNoBySoItem.get(l.soItemId) ?? null) : null,
      itemCode: l.itemCode,
      isSofa: !!l.soItemId && sofaIds.has(l.soItemId),
      allocatedBatchNo: allocated.get(l.soItemId as string) ?? null,
      boundBatchNo: byRef.get(l.lineRef)?.batchNo ?? null,
    })));
    if (setConflicts.length > 0) return { bindings: new Map(), setConflicts };

    return { bindings: out, setConflicts: [] };
  } catch (e) {
    /* eslint-disable-next-line no-console */
    console.error('[ship-commitment] resolve failed (shipping unbound):', e);
    return NO_COMMITMENTS;
  }
}

const bindingList = (m: Map<string, ShipBinding>): ShipBinding[] => {
  const byKey = new Map<string, ShipBinding>();
  for (const b of m.values()) byKey.set(`${b.poNumber}::${b.itemCode}`, b);
  return [...byKey.values()];
};

/** 409 for a sofa set whose modules resolve DIFFERENT incoming POs. Refused,
 *  never silently resolved to one of them: picking a module's PO for the whole
 *  set would stamp the others with a batch their goods will not arrive under,
 *  and the operator is the only one who knows which PO is the real one. */
const sofaSetPoSplitResponse = (conflicts: SofaSetPoConflict[]) => ({
  error: 'sofa_set_po_split',
  message:
    `A sofa set is ONE dye lot, so it must ship against ONE purchase order — these modules resolve different ones: ` +
    conflicts.map((cf) =>
      `${cf.soDocNo}: ` + cf.modules
        .map((m) => `${m.itemCode} -> ${m.batchNo ?? 'no PO'}`)
        .join(', '),
    ).join('; ') +
    `. Point every module of the set at the same purchase order (Purchase Order -> the line -> Source Sales Order line), or ship none of it.`,
  conflicts,
});

async function resolveDoSofaBatchMap(
  sb: any,
  items: Array<{
    so_item_id?: string | null; item_code: string; item_group?: string | null;
    committed_po_batch_no?: string | null;
  }>,
  isDropship: boolean,
  companyId: number | null,
): Promise<Map<string, string>> {
  const batchBySoItem = new Map<string, string>();
  const soItemIds = [...new Set(items.map((it) => it.so_item_id ?? null).filter((x): x is string => !!x))];
  if (soItemIds.length === 0) return batchBySoItem;
  try {
    const { data: bRows, error } = await sb.from('mfg_sales_order_items')
      .select('id, allocated_batch_no').in('id', soItemIds);
    if (!error) for (const r of (bRows ?? []) as Array<{ id: string; allocated_batch_no: string | null }>) {
      if (r.allocated_batch_no) batchBySoItem.set(r.id, r.allocated_batch_no);
    }
  } catch { /* column absent pre-0121 — no allocator batches */ }
  for (const it of items) {
    const sid = it.so_item_id ?? null;
    const committed = it.committed_po_batch_no ?? null;
    if (sid && committed && !batchBySoItem.has(sid)) batchBySoItem.set(sid, committed);
  }
  if (isDropship) {
    const missing = new Set(soItemIds.filter((sid) => !batchBySoItem.has(sid)));
    if (missing.size > 0) {
      const sofaRows = items
        .filter((it) => it.so_item_id && missing.has(it.so_item_id))
        .map((it) => ({ itemCode: it.item_code, itemGroup: it.item_group ?? null, soItemId: it.so_item_id ?? null }));
      const sofaSoIds = await detectSofaSoItemIds(sb, sofaRows, companyId);
      if (sofaSoIds.size > 0) {
        const expected = await resolveExpectedBatchBySoItem(sb, [...sofaSoIds], { onMultiPo: 'latest' });
        for (const [sid, eb] of expected) if (eb.poNumber) batchBySoItem.set(sid, eb.poNumber);
      }
    }
  }
  return batchBySoItem;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function writeDoItemCosts(sb: any, deliveryOrderId: string, rows: Array<{ id: string; [col: string]: unknown }>): Promise<void> {
  if (rows.length === 0) return;
  const { error } = await sb.rpc('do_restamp_item_costs', { p_do: deliveryOrderId, p_rows: rows });
  if (!error) return;
  for (const { id, ...update } of rows) await sb.from('delivery_order_items').update(update).eq('id', id);
}

export async function restampDoActualCost(sb: any, deliveryOrderId: string) {
  try {
    let hdrRes = await sb.from('delivery_orders')
      .select('status, warehouse_id, is_dropship, company_id').eq('id', deliveryOrderId).maybeSingle();
    if (hdrRes.error && (hdrRes.error.message ?? '').includes('is_dropship')) {
      hdrRes = await sb.from('delivery_orders')
        .select('status, warehouse_id, company_id').eq('id', deliveryOrderId).maybeSingle();
    }
    const doHeader = hdrRes.data;
    if (!doHeader) return;
    const status = ((doHeader as { status: string | null }).status ?? '').toUpperCase();
    if (!SHIPPED_STATES.includes(status)) return;
    const headerWarehouseId = (doHeader as { warehouse_id: string | null }).warehouse_id ?? null;
    const isDropship = (doHeader as { is_dropship?: boolean }).is_dropship === true;

    const { data: items } = await sb.from('delivery_order_items')
      .select('id, so_item_id, item_code, qty, item_group, variants, line_total_sen, ship_cost_sen, committed_po_batch_no')
      .eq('delivery_order_id', deliveryOrderId);
    if (!items || items.length === 0) return;

    const lineWh = await resolveDoLineWarehouses(
      sb, items as Array<{ id: string; so_item_id?: string | null }>, headerWarehouseId,
      (doHeader as { company_id?: number | null }).company_id ?? undefined);

    const batchBySoItem = await resolveDoSofaBatchMap(
      sb,
      items as Array<{ so_item_id?: string | null; item_code: string; item_group?: string | null }>,
      isDropship,
      (doHeader as { company_id?: number | null }).company_id ?? null,
    );
    const batchAware = batchBySoItem.size > 0;

    const movSelect = batchAware
      ? 'movement_type, warehouse_id, item_code, variant_key, batch_no, qty, total_cost_sen'
      : 'movement_type, warehouse_id, item_code, variant_key, qty, total_cost_sen';
    const { data: movs } = await sb.from('inventory_movements')
      .select(movSelect)
      .eq('source_doc_type', 'DO')
      .eq('source_doc_id', deliveryOrderId);
    type Agg = { net_qty: number; net_cost: number };
    const aggByBucket = new Map<string, Agg>();
    for (const m of (movs ?? []) as Array<{
      movement_type: string; warehouse_id: string; item_code: string;
      variant_key: string | null; batch_no?: string | null; qty: number; total_cost_sen: number | null;
    }>) {
      const k = `${m.warehouse_id}::${m.item_code}::${m.variant_key ?? ''}::${m.batch_no ?? ''}`;
      let agg = aggByBucket.get(k);
      if (!agg) { agg = { net_qty: 0, net_cost: 0 }; aggByBucket.set(k, agg); }
      const q = Number(m.qty ?? 0);
      const cost = Number(m.total_cost_sen ?? 0);
      if (m.movement_type === 'OUT') { agg.net_qty += q; agg.net_cost += cost; }
      else if (m.movement_type === 'IN') { agg.net_qty -= q; agg.net_cost -= cost; }
    }

    /* Each line takes its SHARE of the bucket's booked cost; the unit cost is
       derived from it, never the reverse. Was `round(cost/qty) * line_qty`,
       which invents money when the per-unit figure is sub-sen — ledger B5. */
    const allocByLine = allocateAcrossBuckets(items as Array<{ id: string; qty: number }>, aggByBucket,
      (it: any) => `${lineWh.get(it.id) ?? ''}::${it.item_code}::${computeVariantKey(it.item_group ?? null, it.variants ?? null)}::${it.so_item_id ? (batchBySoItem.get(it.so_item_id) ?? '') : ''}`);
    const costRows: Array<{ id: string; [col: string]: unknown }> = [];
    for (const it of items as Array<{
      id: string; so_item_id?: string | null; item_code: string; qty: number;
      item_group?: string | null; variants?: VariantAttrs | null; line_total_sen: number | null;
      ship_cost_sen?: number | null;
    }>) {
      const share = allocByLine.get(it.id);
      if (!share) continue;
      const unitCost = share.unitCostSen;
      const qty = Number(it.qty ?? 0);
      const lineTotal = Number(it.line_total_sen ?? 0);
      const lineCost = share.lineCostSen;
      const update: Record<string, number> = {
        unit_cost_sen: unitCost,
        line_cost_sen: lineCost,
        line_margin_sen: lineTotal - lineCost,
      };
      /* Freeze the ship-time FIFO unit cost ONCE (mig 0143). This path re-runs
         on line-set change and, via recost.ts, when a supplier PI lands — each
         re-run overwrites unit_cost_sen IN PLACE with the newest (landed)
         cost, which is what erases the ship-time ② and collapses it into ③.
         freezeShipCost writes ship_cost_sen only while it is still NULL, so
         the FIRST post-ship costing captures the true ② and every later recost
         leaves it untouched — the whole basis of the three-way Fulfillment
         Costing report. Nothing else about the cost numbers changes. */
      const shipFreeze = freezeShipCost(it.ship_cost_sen ?? null, unitCost);
      if (shipFreeze !== undefined) update.ship_cost_sen = shipFreeze;
      costRows.push({ id: it.id, ...update });
    }
    await writeDoItemCosts(sb, deliveryOrderId, costRows);

    await recomputeTotals(sb, deliveryOrderId);
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[restampDoActualCost] failed:', e); }
}

/* Deduct inventory for a DO exactly once. ROBUST: fires on the first
   transition into ANY shipped state (not only DISPATCHED). IDEMPOTENT: a
   pre-insert existence check on the DO id skips re-deduction, and the partial
   UNIQUE index uq_inv_mov_do_source is the hard backstop against a race.
   Best-effort — a movement failure never rolls back the status change
   (audit-DLQ pattern, same as the rest of inventory-movements).

   THE INDEX IS REAL, and this is the only place in the tree that says so with
   evidence. Read live from pg_indexes on 2026-08-11 (Actions run 31417585775,
   "Duplicate movements check (read-only)"):

     CREATE UNIQUE INDEX uq_inv_mov_do_source
       ON scm.inventory_movements
       USING btree (source_doc_type, source_doc_id, item_code, variant_key)
       WHERE (source_doc_type = 'DO'::text)

   Do not re-derive this from the migration tree. Its DDL is prod-only (ported
   from 2990) and migration 0230's own comment enumerates this table's indexes
   as "(warehouse_id, item_code), (source_doc_type, source_doc_id),
   (created_at) and (company_id)" — four non-unique indexes, no mention of the
   four unique ones that are actually there. Reading 0230 is how you conclude
   this guard has no backstop. It has one.

   NOTE WHAT THE KEY DOES NOT CONTAIN: movement_type, warehouse_id, batch_no.
   One (DO, item_code, variant_key) bucket may hold exactly ONE movement row
   of any kind, ever. That is what makes this deduction safe, and it is also
   what resyncInventoryForDo collides with — see the note there. */

async function checkDoStockAvailability(
  sb: any,
  lines: Array<{
    lineRef: string; soItemId: string | null; itemCode: string; itemGroup?: string | null;
    productName: string | null; variantKey: string; qty: number;
  }>,
  headerWarehouseId: string | null,
  companyId: number | undefined,
): Promise<StockShortage[]> {
  const customerGoods = await customerGoodsCodes(sb, lines.map((l) => l.itemCode), companyId);
  const shippable = stockCheckableLines(lines, new Set()).filter((l) => !customerGoods.has(l.itemCode.trim()));
  if (shippable.length === 0) return [];
  const lineWh = await resolveDoLineWarehouses(sb, shippable.map((l) => ({ id: l.lineRef, so_item_id: l.soItemId })), headerWarehouseId, companyId);
  const active = await uncoveredStockCheckLines(sb, shippable, lineWh, companyId);
  if (active.length === 0) return [];
  const onSite = new Set(((await sb.from('warehouses').select('id, code').in('id', [...new Set(lineWh.values())].filter(Boolean))).data ?? [])
    .filter((w: { code: string | null }) => isOnSiteWarehouse(w.code)).map((w: { id: string }) => w.id));
  const unitBound = companyId === HARD_BOUND_COMPANY_ID ? await loadUnitBoundCodes(sb, companyId, active.map((l) => l.itemCode)) : NO_UNIT_BOUND_CODES;
  const shortages: StockShortage[] = [];
  const byWh = new Map<string, Array<{ itemCode: string; productName: string | null; variantKey: string; qty: number }>>();
  const onSiteLines = active.flatMap((l) => { const wh = lineWh.get(l.lineRef) ?? null; return wh && onSite.has(wh) && unitBound.has(l.itemCode) ? [{ ...l, warehouseId: wh }] : []; });
  if (onSiteLines.length > 0) {
    const { data: bal } = await sb.from('inventory_balances').select('warehouse_id, item_code, qty').in('warehouse_id', [...onSite]).in('item_code', [...new Set(onSiteLines.map((l) => l.itemCode))]);
    const onHand = addUp((bal ?? []) as Array<{ warehouse_id: string; item_code: string; qty: number }>, (b) => `${b.warehouse_id}::${b.item_code}`, (b) => Number(b.qty));
    const ordered = await orderedSoItemIds(sb, onSiteLines.map((l) => l.soItemId).filter((x): x is string => !!x));
    for (const l of onSiteLinesWithNothingComing(onSiteLines, unitBound, ordered, onHand)) {
      const available = Math.max(0, onHand.get(`${l.warehouseId}::${l.itemCode}`) ?? 0);
      shortages.push({ itemCode: l.itemCode, productName: l.productName, variantKey: l.variantKey, warehouseId: l.warehouseId, warehouseName: null, needed: Number(l.qty), available, short: Number(l.qty) - available, alternatives: [] });
    }
  }
  for (const l of active) {
    const wh = lineWh.get(l.lineRef) ?? null;
    if (!wh || onSite.has(wh)) continue;
    if (unitBound.has(l.itemCode)) {
      shortages.push({ itemCode: l.itemCode, productName: l.productName, variantKey: l.variantKey, warehouseId: wh, warehouseName: null, needed: Number(l.qty), available: 0, short: Number(l.qty), alternatives: [] });
      continue;
    }
    const arr = byWh.get(wh) ?? [];
    arr.push({ itemCode: l.itemCode, productName: l.productName, variantKey: l.variantKey, qty: Number(l.qty) });
    byWh.set(wh, arr);
  }
  for (const [wh, reqs] of byWh) shortages.push(...(await checkStockAvailability(sb, wh, reqs, companyId)));
  return shortages;
}

function primaryWarehouseOf(lineWarehouses: Array<string | null>): string | null {
  const counts = new Map<string, number>();
  for (const wh of lineWarehouses) {
    if (!wh) continue;
    counts.set(wh, (counts.get(wh) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [wh, n] of counts) if (n > bestN) { best = wh; bestN = n; }
  return best;
}

async function warehouseCodeMap(
  sb: any,
  ids: Array<string | null | undefined>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = [...new Set(ids.filter((x): x is string => !!x))];
  if (uniq.length === 0) return out;
  const { data } = await sb.from('warehouses').select('id, code, name').in('id', uniq);
  for (const w of (data ?? []) as Array<{ id: string; code: string | null; name: string | null }>) {
    out.set(w.id, warehouseLabel(w) ?? '');
  }
  return out;
}

export async function resolveDoLineSourcePos(
  sb: any,
  deliveryOrderId: string,
): Promise<Map<string, string[]>> {
  return resolveDoLineSourcePosImpl(sb, deliveryOrderId);
}

export async function resolveDoSourcePosForDos(
  sb: any,
  doIds: Array<string | null | undefined>,
): Promise<Map<string, string[]>> {
  return resolveDoSourcePosForDosImpl(sb, doIds);
}

async function resolveDoLineRacks(
  sb: any,
  rawItems: Array<{ id: string } & Record<string, unknown>>,
  lineWh: Map<string, string | null>,
): Promise<Map<string, string[]>> {
  const byBucket = new Map<string, Set<string>>();
  try {
    const whIds = new Set<string>();
    const codes = new Set<string>();
    for (const it of rawItems) {
      const wid = lineWh.get(it.id) ?? null;
      const code = (it.item_code as string | null) ?? null;
      if (!wid || !code) continue;
      whIds.add(wid);
      codes.add(code);
    }
    if (whIds.size === 0 || codes.size === 0) return new Map();

    const { data: racks, error: rErr } = await sb.from('warehouse_racks')
      .select('id, rack, warehouse_id').in('warehouse_id', [...whIds]);
    if (rErr || !racks || racks.length === 0) return new Map();
    const rackById = new Map(
      (racks as Array<{ id: string; rack: string | null; warehouse_id: string | null }>)
        .map((r) => [r.id, r]),
    );

    const { data: items, error: iErr } = await pgrestIn(sb.from('warehouse_rack_items')
      .select('rack_id, item_code, variant_key')
      .in('rack_id', [...rackById.keys()]), 'item_code', [...codes]);
    if (iErr) return new Map();
    for (const ri of (items ?? []) as Array<{ rack_id: string; item_code: string; variant_key: string | null }>) {
      const r = rackById.get(ri.rack_id) as { rack: string | null; warehouse_id: string | null } | undefined;
      if (!r || !r.rack || !r.warehouse_id) continue;
      const k = `${r.warehouse_id}::${ri.item_code}::${ri.variant_key ?? ''}`;
      const set = byBucket.get(k) ?? new Set<string>();
      set.add(r.rack);
      byBucket.set(k, set);
    }
  } catch { /* rack tables absent — every line shows a dash (no rack) */ }
  const out = new Map<string, string[]>();
  for (const [k, set] of byBucket.entries()) out.set(k, [...set].sort());
  return out;
}

export async function deductInventoryForDo(sb: any, deliveryOrderId: string, performedBy: string): Promise<string[]> {
  const { count: existing } = await sb
    .from('inventory_movements')
    .select('id', { head: true, count: 'exact' })
    .eq('source_doc_type', 'DO')
    .eq('source_doc_id', deliveryOrderId)
    .eq('movement_type', 'OUT');
  if ((existing ?? 0) > 0) {
    const { count: reversed, error: revErr } = await sb
      .from('inventory_movements')
      .select('id', { head: true, count: 'exact' })
      .eq('source_doc_type', 'ADJUSTMENT')
      .eq('source_doc_id', deliveryOrderId);
    if (revErr) return [`Could not check whether this delivery order's stock was returned by an earlier revert: ${revErr.message}`];
    if ((reversed ?? 0) > 0) {
      return ['Stock was NOT taken out again: this delivery order was reverted to Draft earlier (its stock was returned) and its old stock record was not cleared, so this ship did not take the stock out. Tell IT so the stock can be adjusted by hand.'];
    }
    return [];
  }

  let doHeaderRes = await sb.from('delivery_orders')
    .select('do_number, warehouse_id, is_dropship, company_id, migrated_no_stock')
    .eq('id', deliveryOrderId).maybeSingle();
  if (doHeaderRes.error && (doHeaderRes.error.message ?? '').includes('is_dropship')) {
    doHeaderRes = await sb.from('delivery_orders')
      .select('do_number, warehouse_id, company_id, migrated_no_stock')
      .eq('id', deliveryOrderId).maybeSingle();
  }
  if (doHeaderRes.error && (doHeaderRes.error.message ?? '').includes('migrated_no_stock')) {
    doHeaderRes = await sb.from('delivery_orders')
      .select('do_number, warehouse_id, company_id')
      .eq('id', deliveryOrderId).maybeSingle();
  }
  const doHeader = doHeaderRes.data;
  /* IDEMPOTENCY GUARD #2, and why #1 is not enough: #1 asks "did this DO write
     an OUT?", and for migrated paperwork the answer is legitimately no, forever
     — so the guard against double-deducting is the one that lets it in. Reached
     by reverting a migrated DO to DRAFT (which reverses nothing, correctly) and
     shipping it again. lib/migrated-no-stock.ts. */
  if (isMigratedNoStock(doHeader as { migrated_no_stock?: boolean | null } | null)) return [];
  const { data: items } = await sb.from('delivery_order_items')
    .select('id, so_item_id, item_code, description, qty, item_group, variants, rack_id, committed_po_batch_no')
    .eq('delivery_order_id', deliveryOrderId);
  const headerWarehouseId = (doHeader as { warehouse_id: string | null } | null)?.warehouse_id ?? null;
  const doNo = (doHeader as { do_number: string } | null)?.do_number ?? deliveryOrderId;
  const isDropship = (doHeader as { is_dropship?: boolean } | null)?.is_dropship === true;
  if (!items) return [];
  const customerGoods = await customerGoodsCodes(sb, (items as Array<{ item_code: string }>).map((it) => it.item_code),
    (doHeader as { company_id?: number | null } | null)?.company_id ?? null);

  const lineWh = await resolveDoLineWarehouses(
    sb, items as Array<{ id: string; so_item_id?: string | null }>, headerWarehouseId,
    (doHeader as { company_id?: number | null } | null)?.company_id ?? undefined);

  const batchBySoItem = await resolveDoSofaBatchMap(
    sb,
    items as Array<{ so_item_id?: string | null; item_code: string; item_group?: string | null }>,
    isDropship,
    (doHeader as { company_id?: number | null } | null)?.company_id ?? null,
  );

  const byKey = new Map<string, {
    warehouse_id: string; item_code: string; variant_key: string; product_name: string | null; qty: number; batch_no: string | null;
  }>();
  for (const it of (items as Array<{ id: string; so_item_id?: string | null; item_code: string; description: string | null; qty: number; item_group?: string | null; variants?: VariantAttrs | null }>)) {
    if (isServiceLine({ itemGroup: it.item_group, itemCode: it.item_code })) continue;
    if (customerGoods.has(String(it.item_code ?? '').trim())) continue;
    const qty = Number(it.qty ?? 0);
    if (qty <= 0) continue;
    const warehouseId = lineWh.get(it.id) ?? null;
    if (!warehouseId) continue;
    const variantKey = computeVariantKey(it.item_group ?? null, it.variants ?? null);
    const batchNo = it.so_item_id ? (batchBySoItem.get(it.so_item_id) ?? null) : null;
    const k = `${warehouseId}::${it.item_code}::${variantKey}::${batchNo ?? ''}`;
    const cur = byKey.get(k);
    if (cur) { cur.qty += qty; }
    else byKey.set(k, { warehouse_id: warehouseId, item_code: it.item_code, variant_key: variantKey, product_name: it.description, qty, batch_no: batchNo });
  }
  const movements = [...byKey.values()].map((m) => ({
    movement_type: 'OUT' as const,
    warehouse_id: m.warehouse_id,
    item_code: m.item_code,
    variant_key: m.variant_key,
    product_name: m.product_name,
    qty: m.qty,
    source_doc_type: 'DO' as const,
    source_doc_id: deliveryOrderId,
    source_doc_no: doNo,
    ...(m.batch_no ? { batch_no: m.batch_no } : {}),
    performed_by: performedBy,
  }));
  const movementErrors: string[] = [];
  if (movements.length > 0) {
    const res = await writeMovements(sb, movements, (doHeader as { company_id?: number | null } | null)?.company_id ?? null);
    if (!res.ok) movementErrors.push(`OUT ${doNo}: ${res.reason ?? 'unknown'}`);
    await restampDoActualCost(sb, deliveryOrderId);
    try {
      const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
      await queueAllocationRecompute(sb, 'post-do-ship');
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-do-ship failed:', e); }
  }
  try {
    await stockOutDoLinesFromRacks(sb, deliveryOrderId, doNo, performedBy, lineWh, items as Array<Record<string, unknown>>, (doHeader as { company_id?: number | null } | null)?.company_id ?? null);
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[do-rack] stock-out failed:', e); }
  return movementErrors;
}

// ── DO rack stock-out (REC P4) ───────────────────────────────────────────────
// Mirror of grn-rack-sync.placeGrnLinesOnRacks, in reverse: on the DO's first
// ship, take each goods line's qty OFF a physical rack and log a STOCK_OUT
// warehouse_rack_movement. Source rack = the line's explicit rack_id (operator
// pick) when set, else auto-pick the rack(s) holding that product in the line's
// ship-from warehouse (FIFO by stocked_in_date). Called from the single
// deductInventoryForDo chokepoint (past its idempotency guard) so it runs once
// per DO regardless of which UI path dispatched. Best-effort throughout — the
// separate rack ledger must never break the FIFO stock OUT.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function stockOutDoLinesFromRacks(
  sb: any,
  deliveryOrderId: string,
  doNo: string,
  performedBy: string,
  lineWh: Map<string, string | null>,
  items: Array<Record<string, unknown>>,
  companyId: number | null,
): Promise<void> {
  const RACK_REASON = 'Delivery order dispatch';
  const { count: already } = await sb.from('warehouse_rack_movements')
    .select('id', { head: true, count: 'exact' })
    .eq('movement_type', 'STOCK_OUT').eq('source_doc_no', doNo).eq('reason', RACK_REASON);
  if ((already ?? 0) > 0) return;

  const companyCol = companyId != null ? { company_id: companyId } : {};
  const touchedRacks = new Set<string>();

  const customerGoods = await customerGoodsCodes(sb, items.map((it) => String(it.item_code ?? '')), companyId);
  type Line = { it: Record<string, unknown>; qty: number; itemCode: string; warehouseId: string; explicitRackId: string | null };
  const lines: Line[] = [];
  for (const it of items) {
    if (isServiceLine({ itemGroup: it.item_group as string | null, itemCode: it.item_code as string })) continue;
    if (customerGoods.has(String(it.item_code ?? '').trim())) continue;
    const qty = Number(it.qty ?? 0);
    if (qty <= 0) continue;
    const itemCode = (it.item_code as string | null) ?? null;
    if (!itemCode) continue;
    const warehouseId = lineWh.get(it.id as string) ?? null;
    if (!warehouseId) continue;
    lines.push({ it, qty, itemCode, warehouseId, explicitRackId: (it.rack_id as string | null) ?? null });
  }
  if (lines.length === 0) return;

  type RackRow = { id: string; rack: string | null; warehouse_id: string | null };
  const explicitIds = [...new Set(lines.map((l) => l.explicitRackId).filter((x): x is string => !!x))];
  const autoWhs = [...new Set(lines.filter((l) => !l.explicitRackId).map((l) => l.warehouseId))];
  const [explicitRes, whRes] = await Promise.all([
    explicitIds.length ? scopeToCompanyIdOrOpen(sb.from('warehouse_racks').select('id, rack, warehouse_id').in('id', explicitIds), companyId) : Promise.resolve({ data: [] }),
    autoWhs.length ? scopeToCompanyIdOrOpen(sb.from('warehouse_racks').select('id, rack, warehouse_id').in('warehouse_id', autoWhs), companyId) : Promise.resolve({ data: [] }),
  ]);
  const rackById = new Map<string, RackRow>();
  for (const r of [...(((explicitRes as { data: RackRow[] | null }).data) ?? []), ...(((whRes as { data: RackRow[] | null }).data) ?? [])]) rackById.set(r.id, r);
  if (rackById.size === 0) return;
  const racksFor = (l: Line): string[] => (l.explicitRackId
    ? (rackById.has(l.explicitRackId) ? [l.explicitRackId] : [])
    : [...rackById.values()].filter((r) => r.warehouse_id === l.warehouseId).map((r) => r.id));

  type Placement = { id: string; rack_id: string; item_code: string; qty: number; stocked_in_date: string };
  const { data: placements } = await scopeToCompanyIdOrOpen(sb.from('warehouse_rack_items')
    .select('id, rack_id, item_code, qty, stocked_in_date')
    .in('rack_id', [...rackById.keys()]).in('item_code', [...new Set(lines.map((l) => l.itemCode))]), companyId)
    .order('stocked_in_date', { ascending: true });
  const placementRows = (placements ?? []) as Placement[];
  const left = new Map<string, number>();
  for (const p of placementRows) left.set(p.id, Number(p.qty));

  const moveRows: Array<Record<string, unknown>> = [];
  for (const l of lines) {
    const rackIds = new Set(racksFor(l));
    if (rackIds.size === 0) continue;
    let remaining = l.qty;
    const outByRack = new Map<string, number>();
    for (const p of placementRows) {
      if (remaining <= 0) break;
      if (p.item_code !== l.itemCode || !rackIds.has(p.rack_id)) continue;
      const onRack = left.get(p.id) ?? 0;
      if (onRack <= 0) continue;
      const take = Math.min(onRack, remaining);
      left.set(p.id, onRack - take);
      outByRack.set(p.rack_id, (outByRack.get(p.rack_id) ?? 0) + take);
      remaining -= take;
    }
    if (outByRack.size === 0) {
      if (!l.explicitRackId) continue;
      outByRack.set(l.explicitRackId, l.qty);
    }
    for (const [rackId, movedQty] of outByRack) {
      const r = rackById.get(rackId);
      touchedRacks.add(rackId);
      moveRows.push({
        ...companyCol,
        movement_type: 'STOCK_OUT',
        rack_id: rackId,
        rack_label: r?.rack ?? null,
        warehouse_id: r?.warehouse_id ?? l.warehouseId,
        item_code: l.itemCode,
        product_name: (l.it.description as string | null) ?? null,
        source_doc_no: doNo,
        quantity: movedQty,
        reason: RACK_REASON,
        performed_by: performedBy,
      });
    }
  }

  const gone = placementRows.filter((p) => (left.get(p.id) ?? 0) <= 0 && Number(p.qty) > 0).map((p) => p.id);
  const byQty = new Map<number, string[]>();
  for (const p of placementRows) {
    const q = left.get(p.id) ?? 0;
    if (q > 0 && q !== Number(p.qty)) byQty.set(q, [...(byQty.get(q) ?? []), p.id]);
  }
  if (gone.length) await scopeToCompanyIdOrOpen(sb.from('warehouse_rack_items').delete().in('id', gone), companyId);
  for (const [q, ids] of byQty) await scopeToCompanyIdOrOpen(sb.from('warehouse_rack_items').update({ qty: q }).in('id', ids), companyId);
  if (moveRows.length > 0) await sb.from('warehouse_rack_movements').insert(moveRows);

  await refreshRackStatuses(sb, [...touchedRacks]);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function refreshRackStatuses(sb: any, rackIds: string[]): Promise<void> {
  if (rackIds.length === 0) return;
  if (rackIds.length === 1) { await refreshRackStatusInline(sb, rackIds[0]!); return; }
  const [{ data: held }, { data: racks }] = await Promise.all([
    sb.from('warehouse_rack_items').select('rack_id').in('rack_id', rackIds),
    sb.from('warehouse_racks').select('id, reserved').in('id', rackIds),
  ]);
  const occupied = new Set(((held ?? []) as Array<{ rack_id: string }>).map((r) => r.rack_id));
  const reserved = new Set(((racks ?? []) as Array<{ id: string; reserved: boolean | null }>).filter((r) => r.reserved).map((r) => r.id));
  const byStatus = new Map<string, string[]>();
  for (const id of rackIds) {
    const status = occupied.has(id) ? 'OCCUPIED' : reserved.has(id) ? 'RESERVED' : 'EMPTY';
    byStatus.set(status, [...(byStatus.get(status) ?? []), id]);
  }
  const now = new Date().toISOString();
  for (const [status, ids] of byStatus) await sb.from('warehouse_racks').update({ status, updated_at: now }).in('id', ids);
}

// Recompute + persist a rack's derived status (items win over the reserved
// flag). Local twin of warehouse.ts refreshRackStatus / grn-rack-sync's copy —
// kept here so the DO route has no cross-route import.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function refreshRackStatusInline(sb: any, rackId: string): Promise<void> {
  const { count } = await sb.from('warehouse_rack_items')
    .select('id', { head: true, count: 'exact' }).eq('rack_id', rackId);
  const { data: rack } = await sb.from('warehouse_racks')
    .select('reserved').eq('id', rackId).maybeSingle();
  const status = (count ?? 0) > 0 ? 'OCCUPIED' : (rack?.reserved ? 'RESERVED' : 'EMPTY');
  await sb.from('warehouse_racks').update({ status, updated_at: new Date().toISOString() }).eq('id', rackId);
}

// ── DO rack stock-out REVERSAL (on cancel) ───────────────────────────────────
// A cancelled DO returns its FIFO stock (reverseInventoryForDo); do the same for
// the physical rack ledger. For each STOCK_OUT this DO logged, log a balancing
// STOCK_IN and put the qty back on the same rack (best-effort: re-creates a rack
// item so occupancy recovers — original customer/date metadata is not restored).
// Idempotent on the STOCK_IN marker so a double-cancel never double-credits.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function returnDoRacksOnCancel(sb: any, deliveryOrderId: string, doNo: string, performedBy: string, companyId: number | null): Promise<void> {
  const OUT_REASON = 'Delivery order dispatch';
  const IN_REASON = 'DO cancelled';
  const { count: alreadyBack } = await sb.from('warehouse_rack_movements')
    .select('id', { head: true, count: 'exact' })
    .eq('movement_type', 'STOCK_IN').eq('source_doc_no', doNo).eq('reason', IN_REASON);
  if ((alreadyBack ?? 0) > 0) return;

  const { data: outs } = await sb.from('warehouse_rack_movements')
    .select('rack_id, rack_label, warehouse_id, item_code, product_name, quantity')
    .eq('movement_type', 'STOCK_OUT').eq('source_doc_no', doNo).eq('reason', OUT_REASON);
  const outRows = (outs ?? []) as Array<{ rack_id: string | null; rack_label: string | null; warehouse_id: string | null; item_code: string; product_name: string | null; quantity: number }>;
  if (outRows.length === 0) return;

  const companyCol = companyId != null ? { company_id: companyId } : {};
  const today = todayMyt();
  const touchedRacks = new Set<string>();

  for (const o of outRows) {
    if (o.rack_id) {
      await sb.from('warehouse_rack_items').insert({
        ...companyCol,
        rack_id: o.rack_id,
        item_code: o.item_code,
        product_name: o.product_name,
        source_doc_no: doNo,
        qty: o.quantity,
        stocked_in_date: today,
        notes: 'Returned on DO cancel',
      });
      touchedRacks.add(o.rack_id);
    }
    await sb.from('warehouse_rack_movements').insert({
      ...companyCol,
      movement_type: 'STOCK_IN',
      rack_id: o.rack_id,
      rack_label: o.rack_label,
      warehouse_id: o.warehouse_id,
      item_code: o.item_code,
      product_name: o.product_name,
      source_doc_no: doNo,
      quantity: o.quantity,
      reason: IN_REASON,
      performed_by: performedBy,
    });
  }
  for (const rackId of touchedRacks) await refreshRackStatusInline(sb, rackId);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- unchanged from before the export; the PostgREST shim has no honest type until schema.pg.ts covers the SCM tables.
export async function resyncInventoryForDo(sb: any, deliveryOrderId: string, performedBy: string) {
  let hdrRes = await sb.from('delivery_orders')
    .select('do_number, status, warehouse_id, is_dropship, company_id, migrated_no_stock')
    .eq('id', deliveryOrderId).maybeSingle();
  if (hdrRes.error && (hdrRes.error.message ?? '').includes('is_dropship')) {
    hdrRes = await sb.from('delivery_orders')
      .select('do_number, status, warehouse_id, company_id, migrated_no_stock')
      .eq('id', deliveryOrderId).maybeSingle();
  }
  if (hdrRes.error && (hdrRes.error.message ?? '').includes('migrated_no_stock')) {
    hdrRes = await sb.from('delivery_orders')
      .select('do_number, status, warehouse_id, company_id')
      .eq('id', deliveryOrderId).maybeSingle();
  }
  const doHeader = hdrRes.data;
  if (!doHeader) return;
  const status = ((doHeader as { status: string | null }).status ?? '').toUpperCase();
  if (!SHIPPED_STATES.includes(status)) return;
  /* MIGRATED PAPERWORK — the DO twin of the GRN cancel defect, and worse: it
     fires on an ordinary line edit, not a cancel. The delta below is
     `target_qty − current_net_out`, and current_net_out is 0 for every bucket of
     a migrated DO, so ONE line edit writes a full OUT for EVERY line. Returns
     before computing a delta: there is nothing to sync its ledger TO, and a
     partial correction on a document with no primary posting is not a safer
     half-measure. lib/migrated-no-stock.ts. */
  if (isMigratedNoStock(doHeader as { migrated_no_stock?: boolean | null })) return;
  const headerWarehouseId = (doHeader as { warehouse_id: string | null }).warehouse_id ?? null;
  const doNo = (doHeader as { do_number: string }).do_number;
  const isDropship = (doHeader as { is_dropship?: boolean }).is_dropship === true;

  const { data: items } = await sb.from('delivery_order_items')
    .select('id, so_item_id, item_code, description, qty, item_group, variants, committed_po_batch_no')
    .eq('delivery_order_id', deliveryOrderId);
  const lineWh = await resolveDoLineWarehouses(
    sb, (items ?? []) as Array<{ id: string; so_item_id?: string | null }>, headerWarehouseId,
    (doHeader as { company_id?: number | null }).company_id ?? undefined);

  const batchBySoItem = await resolveDoSofaBatchMap(
    sb,
    (items ?? []) as Array<{ so_item_id?: string | null; item_code: string; item_group?: string | null }>,
    isDropship,
      (doHeader as { company_id?: number | null }).company_id ?? null,
  );
  const batchAware = batchBySoItem.size > 0;

  type Bucket = { warehouse_id: string; item_code: string; variant_key: string; product_name: string | null; qty: number; batch_no: string | null };
  const targetByBucket = new Map<string, Bucket>();
  const customerGoods = await customerGoodsCodes(sb, ((items ?? []) as Array<{ item_code: string }>).map((it) => it.item_code),
    (doHeader as { company_id?: number | null }).company_id ?? null);
  for (const it of (items as Array<{ id: string; so_item_id?: string | null; item_code: string; description: string | null; qty: number; item_group?: string | null; variants?: VariantAttrs | null }> ?? [])) {
    if (isServiceLine({ itemGroup: it.item_group, itemCode: it.item_code })) continue;
    if (customerGoods.has(String(it.item_code ?? '').trim())) continue;
    const qty = Number(it.qty ?? 0);
    if (qty <= 0) continue;
    const warehouseId = lineWh.get(it.id) ?? null;
    if (!warehouseId) continue;
    const variant_key = computeVariantKey(it.item_group ?? null, it.variants ?? null);
    const batch_no = it.so_item_id ? (batchBySoItem.get(it.so_item_id) ?? null) : null;
    const k = `${warehouseId}::${it.item_code}::${variant_key}::${batch_no ?? ''}`;
    const cur = targetByBucket.get(k);
    if (cur) { cur.qty += qty; }
    else targetByBucket.set(k, { warehouse_id: warehouseId, item_code: it.item_code, variant_key, product_name: it.description, qty, batch_no });
  }

  const baseSelect = batchAware
    ? 'movement_type, warehouse_id, item_code, variant_key, batch_no, qty, unit_cost_sen, total_cost_sen, product_name'
    : 'movement_type, warehouse_id, item_code, variant_key, qty, unit_cost_sen, total_cost_sen, product_name';
  let movsRes = await sb.from('inventory_movements')
    .select(`${baseSelect}, correction_seq`)
    .eq('source_doc_type', 'DO')
    .eq('source_doc_id', deliveryOrderId);
  if (movsRes.error && (movsRes.error.message ?? '').includes('correction_seq')) {
    movsRes = await sb.from('inventory_movements')
      .select(baseSelect)
      .eq('source_doc_type', 'DO')
      .eq('source_doc_id', deliveryOrderId);
  }
  const movs = movsRes.data;
  type Agg = { out_qty: number; in_qty: number; out_total_cost: number; product_name: string | null; max_seq: number };
  const aggByBucket = new Map<string, Agg>();
  for (const m of (movs ?? []) as Array<{
    movement_type: string; warehouse_id: string; item_code: string; variant_key: string | null; batch_no?: string | null;
    qty: number; unit_cost_sen: number | null; total_cost_sen: number | null; product_name: string | null;
    correction_seq?: number | null;
  }>) {
    const k = `${m.warehouse_id}::${m.item_code}::${m.variant_key ?? ''}::${m.batch_no ?? ''}`;
    let agg = aggByBucket.get(k);
    if (!agg) { agg = { out_qty: 0, in_qty: 0, out_total_cost: 0, product_name: m.product_name, max_seq: 0 }; aggByBucket.set(k, agg); }
    if (m.movement_type === 'OUT') {
      agg.out_qty += Number(m.qty ?? 0);
      agg.out_total_cost += Number(m.total_cost_sen ?? 0);
    } else if (m.movement_type === 'IN') {
      agg.in_qty += Number(m.qty ?? 0);
    }
    agg.max_seq = Math.max(agg.max_seq, Number(m.correction_seq ?? 0));
    if (!agg.product_name) agg.product_name = m.product_name;
  }

  const allKeys = new Set<string>([...targetByBucket.keys(), ...aggByBucket.keys()]);
  type MovOut = Parameters<typeof writeMovements>[1][number];
  const writes: MovOut[] = [];
  const returns: Array<{
    warehouse_id: string; item_code: string; variant_key: string;
    batch_no: string | null; qty: number; correction_seq: number;
    fallback: MovOut;
  }> = [];
  for (const k of allKeys) {
    const t = targetByBucket.get(k);
    const a = aggByBucket.get(k) ?? { out_qty: 0, in_qty: 0, out_total_cost: 0, product_name: null, max_seq: 0 };
    const target_qty = t?.qty ?? 0;
    const current_net_out = a.out_qty - a.in_qty;
    const delta = target_qty - current_net_out;
    if (delta === 0) continue;
    const parts = k.split('::');
    const warehouse_id = parts[0] ?? '';
    const item_code = parts[1] ?? '';
    const variant_key = parts[2] ?? '';
    const batch_no = parts[3] || null;
    const product_name = t?.product_name ?? a.product_name ?? null;
    const correction_seq = a.max_seq + 1;
    if (delta > 0) {
      writes.push({
        movement_type: 'OUT',
        warehouse_id,
        item_code, variant_key, product_name,
        qty: delta,
        source_doc_type: 'DO',
        source_doc_id: deliveryOrderId,
        source_doc_no: doNo,
        correction_seq,
        performed_by: performedBy,
        notes: 'Resync: line qty increased / line added (shipped DO).',
        ...(batch_no ? { batch_no } : {}),
      });
    } else {
      /* delta < 0 — a line qty was reduced or the line deleted. Give the stock
         back AT ORIGINAL COST: fn_return_do_units_at_cost (mig 0291) returns each
         unit to the lot that paid for it and writes its own balancing IN at
         cost 0, so a priced row here would double-count the value.
         The fallback is the old blended-average IN, which mixes costed with
         uncosted units ("ship anyway" leaves short units at cost 0) and is wrong
         either way. Kept only for a database without 0286, where posting nothing
         would leave shipped stock permanently deducted. */
      const unit_cost_sen = a.out_qty > 0 ? Math.round(a.out_total_cost / a.out_qty) : 0;
      returns.push({
        warehouse_id, item_code, variant_key, batch_no,
        qty: -delta,
        correction_seq,
        fallback: {
          movement_type: 'IN',
          warehouse_id,
          item_code, variant_key, product_name,
          qty: -delta,
          unit_cost_sen,
          source_doc_type: 'DO',
          source_doc_id: deliveryOrderId,
          source_doc_no: doNo,
          correction_seq,
          performed_by: performedBy,
          notes: 'Resync: line qty reduced / line deleted (shipped DO).',
          ...(batch_no ? { batch_no } : {}),
        },
      });
    }
  }

  const rpcHandled: MovOut[] = [];
  for (const r of returns) {
    let handled = false;
    try {
      const { error: rtErr } = await sb.rpc('fn_return_do_units_at_cost', {
        p_do_id: deliveryOrderId,
        p_warehouse_id: r.warehouse_id,
        p_item_code: r.item_code,
        p_variant_key: r.variant_key,
        p_batch_no: r.batch_no,
        p_qty: r.qty,
        p_correction_seq: r.correction_seq,
        p_performed_by: performedBy ?? null,
        p_notes: 'Resync: line qty reduced / line deleted (shipped DO).',
      });
      if (!rtErr) handled = true;
      else if (!(rtErr.message ?? '').includes('fn_return_do_units_at_cost')) {
        /* eslint-disable-next-line no-console */
        console.error('[do-resync] return-at-cost fn failed (falling back to blended IN):', rtErr.message);
      }
    } catch (e) {
      /* eslint-disable-next-line no-console */
      console.error('[do-resync] return-at-cost fn exception (falling back to blended IN):', e);
    }
    if (handled) rpcHandled.push(r.fallback);
    else writes.push(r.fallback);
  }

  if (writes.length > 0 || rpcHandled.length > 0) {
    const wrote = writes.length > 0
      ? await writeMovements(sb, writes, (doHeader as { company_id?: number | null }).company_id ?? null)
      : { ok: true as const, reason: undefined };
    if (!wrote.ok) {
      /* eslint-disable-next-line no-console */
      console.error(`[do-resync] movement write FAILED for DO ${deliveryOrderId}: ${wrote.reason ?? 'unknown'}`);
      try {
        await recordEntityAudit(sb, {
          entityType: 'DELIVERY_ORDER',
          entityId: deliveryOrderId,
          entityDocNo: (doHeader as { do_number?: string | null }).do_number ?? null,
          action: 'RECOUNT_FAILED',
          companyId: (doHeader as { company_id?: number | null }).company_id ?? null,
          source: 'resyncInventoryForDo',
          note:
            `Line edit committed on a shipped DO but the resync delta movements were NOT written ` +
            `(${writes.length} row(s)): ${wrote.reason ?? 'unknown'}. The ledger does not reflect this edit ` +
            `until /inventory/reconcile or a re-save repairs it.`,
        });
      } catch { /* audit is best-effort too — the console line above still stands */ }
      return;
    }
    await reconcileUncostedAfterIn(sb, [...writes, ...rpcHandled], performedBy);
    await restampDoActualCost(sb, deliveryOrderId);
    try {
      const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
      await queueAllocationRecompute(sb, 'post-do-resync');
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-do-resync failed:', e); }
  }
}

export async function reverseInventoryForDo(sb: any, deliveryOrderId: string, performedBy: string): Promise<string[]> {
  // Idempotency guard — has this DO already been reversed? Reversal rows are
  // tagged source_doc_type='ADJUSTMENT' + this DO's id. They may be ADJUSTMENT
  // (non-sofa) OR a batch-restoring IN (sofa, Stage 4), so DON'T filter on
  // movement_type — either kind means we already reversed.
  const { count: existing } = await sb
    .from('inventory_movements')
    .select('id', { head: true, count: 'exact' })
    .eq('source_doc_type', 'ADJUSTMENT')
    .eq('source_doc_id', deliveryOrderId);
  if ((existing ?? 0) > 0) return [];

  let hdrRes = await sb.from('delivery_orders')
    .select('do_number, warehouse_id, is_dropship, company_id')
    .eq('id', deliveryOrderId).maybeSingle();
  if (hdrRes.error && (hdrRes.error.message ?? '').includes('is_dropship')) {
    hdrRes = await sb.from('delivery_orders')
      .select('do_number, warehouse_id, company_id')
      .eq('id', deliveryOrderId).maybeSingle();
  }
  const doHeader = hdrRes.data;
  const doNo = (doHeader as { do_number: string } | null)?.do_number ?? deliveryOrderId;
  const isDropship = (doHeader as { is_dropship?: boolean } | null)?.is_dropship === true;

  /* ── Drop-ship DO (audit C2 + H4, migration 0088) ──────────────────────────
     A drop-ship DO's BATCHED buckets must NOT be reversed with a batched IN:
       C2 — cancel BEFORE receive: the OUT consumed no lot (0 cost), so a
            batched IN makes the FIFO trigger mint a PHANTOM open lot (qty N,
            batch = the bound PO number) for stock that was never received —
            sofa coverage then sees shippable stock that doesn't exist.
       H4 — cancel AFTER receive: the receipt-time reconcile's
            inventory_lot_consumptions stay attributed to the now-cancelled DO
            (overstated COGS) and the restored unit sits in a synthetic lot
            that recost.ts never re-costs.
     fn_reverse_dropship_do_out instead restores + deletes the DO's lot
     consumptions (original lots come back at original cost), zeroes the OUT
     cost stamps, and writes a balance-only add-back per batched bucket (its
     trigger-minted lot is closed inside the fn). Unbatched buckets fall
     through to the plain ADJUSTMENT path below, unchanged. If the fn is
     missing (pre-0088) or errors, we fall back to the legacy batched-IN
     reversal so a cancel NEVER leaves stock permanently deducted. */
  let dropshipBatchedHandled = false;
  if (isDropship) {
    try {
      const { error: dsErr } = await sb.rpc('fn_reverse_dropship_do_out', {
        p_do_id: deliveryOrderId,
        p_performed_by: performedBy ?? null,
      });
      if (!dsErr) {
        dropshipBatchedHandled = true;
      } else if (!(dsErr.message ?? '').includes('fn_reverse_dropship_do_out')) {
        /* eslint-disable-next-line no-console */
        console.error('[dropship] cancel reversal fn failed (falling back to batched IN):', dsErr.message);
      }
    } catch (e) {
      /* eslint-disable-next-line no-console */
      console.error('[dropship] cancel reversal fn exception (falling back to batched IN):', e);
    }
  }

  /* ── NON-drop-ship DO cancel (audit R4, migration 0198) ────────────────────
     A cancelled NORMAL DO must restore its ORIGINAL lots at their ORIGINAL
     per-lot cost and DELETE its inventory_lot_consumptions rows, exactly as the
     drop-ship path does — otherwise a cancelled sale's COGS stays in the ledger
     and the stock re-enters as an average-cost lot at the BACK of the FIFO queue.
     fn_reverse_do_out(..., p_batched_only := FALSE) does this for ALL buckets
     (plain AND sofa). On success the route writes NO add-back rows below (the fn
     handled every bucket). If the fn is missing (pre-0198) or errors, we fall
     back to the legacy average-cost ADJUSTMENT / batch-restoring IN so a cancel
     NEVER leaves stock permanently deducted. */
  let nonDropshipHandled = false;
  if (!isDropship) {
    try {
      const { error: rvErr } = await sb.rpc('fn_reverse_do_out', {
        p_do_id: deliveryOrderId,
        p_performed_by: performedBy ?? null,
        p_batched_only: false,
      });
      if (!rvErr) {
        nonDropshipHandled = true;
      } else if (!(rvErr.message ?? '').includes('fn_reverse_do_out')) {
        /* eslint-disable-next-line no-console */
        console.error('[do-cancel] reversal fn failed (falling back to ADJUSTMENT):', rvErr.message);
      }
    } catch (e) {
      /* eslint-disable-next-line no-console */
      console.error('[do-cancel] reversal fn exception (falling back to ADJUSTMENT):', e);
    }
  }

  const sel = 'movement_type, warehouse_id, item_code, variant_key, batch_no, qty, total_cost_sen, product_name';
  let movsRes = await sb.from('inventory_movements').select(sel)
    .eq('source_doc_type', 'DO').eq('source_doc_id', deliveryOrderId);
  if (movsRes.error && (movsRes.error.message ?? '').includes('batch_no')) {
    movsRes = await sb.from('inventory_movements')
      .select('movement_type, warehouse_id, item_code, variant_key, qty, total_cost_sen, product_name')
      .eq('source_doc_type', 'DO').eq('source_doc_id', deliveryOrderId);
  }
  const movs = movsRes.data;

  const movements = buildDoReversalRows(movs ?? [], {
    deliveryOrderId,
    doNo,
    performedBy,
    dropshipBatchedHandled,
    nonDropshipHandled,
  });
  if (movements.length > 0) {
    const companyId = (doHeader as { company_id?: number | null } | null)?.company_id ?? null;
    const wrote = await writeMovements(sb, movements, companyId);
    if (!wrote.ok) {
      const reason = wrote.reason ?? 'unknown';
      /* eslint-disable-next-line no-console */
      console.error(`[do-reverse] reversal movements FAILED for DO ${deliveryOrderId}: ${reason}`);
      try {
        await recordEntityAudit(sb, {
          entityType: 'DELIVERY_ORDER',
          entityId: deliveryOrderId,
          entityDocNo: (doHeader as { do_number?: string | null } | null)?.do_number ?? null,
          action: 'RECOUNT_FAILED',
          companyId,
          source: 'reverseInventoryForDo',
          note:
            `DO cancelled but the reversing movements were NOT written (${movements.length} row(s)): ${reason}. ` +
            `The shipped stock is still deducted until /inventory/reconcile or a re-cancel repairs it.`,
        });
      } catch { /* audit is best-effort too — the console line above still stands */ }
      return [`DO reversal movements failed: ${reason}`];
    }
    await reconcileUncostedAfterIn(sb, movements, performedBy);
  }
  return [];
}

async function doLineConsumedQty(sb: any, doItemId: string): Promise<number> {
  let invoiced = 0, returned = 0;
  const { data: siLines } = await sb.from('sales_invoice_items')
    .select('qty, sales_invoice_id').eq('do_item_id', doItemId);
  const siRows = (siLines ?? []) as Array<{ qty: number; sales_invoice_id: string }>;
  const siIds = [...new Set(siRows.map((l) => l.sales_invoice_id).filter(Boolean))];
  if (siIds.length > 0) {
    const { data: sis } = await sb.from('sales_invoices').select('id, status').in('id', siIds);
    const active = new Set(((sis ?? []) as Array<{ id: string; status: string | null }>)
      .filter((s) => (s.status ?? '').toUpperCase() !== 'CANCELLED').map((s) => s.id));
    for (const l of siRows) if (active.has(l.sales_invoice_id)) invoiced += Number(l.qty ?? 0);
  }
  const { data: drLines } = await sb.from('delivery_return_items')
    .select('qty_returned, delivery_return_id').eq('do_item_id', doItemId);
  const drRows = (drLines ?? []) as Array<{ qty_returned: number; delivery_return_id: string }>;
  const drIds = [...new Set(drRows.map((l) => l.delivery_return_id).filter(Boolean))];
  if (drIds.length > 0) {
    const { data: drs } = await sb.from('delivery_returns').select('id, status').in('id', drIds);
    const active = new Set(((drs ?? []) as Array<{ id: string; status: string | null }>)
      .filter((d) => (d.status ?? '').toUpperCase() !== 'CANCELLED').map((d) => d.id));
    for (const l of drRows) if (active.has(l.delivery_return_id)) returned += Number(l.qty_returned ?? 0);
  }
  return invoiced + returned;
}

type DeliverableLine = {
  soItemId: string;
  docNo: string;
  debtorCode: string | null;
  debtorName: string | null;
  itemCode: string;
  itemGroup: string | null;
  description: string | null;
  description2: string | null;
  uom: string | null;
  qty: number;
  unitPriceSen: number;
  unitCostSen: number;
  discountSen: number;
  variants: unknown;
  gapInches: number | null;
  divanHeightInches: number | null;
  divanPriceSen: number;
  legHeightInches: number | null;
  legPriceSen: number;
  customSpecials: unknown;
  lineSuffix: string | null;
  specialOrderPriceSen: number;
  delivered: number;
  returned: number;
  remaining: number;
  lineSeq: number;
};

export async function soDeliverableRemaining(
  sb: any,
  soDocNos: string[],
  { stepTimer, readLinkedBySoNumber = false }: { stepTimer?: StepTimer; readLinkedBySoNumber?: boolean } = {},
): Promise<Map<string, DeliverableLine>> {
  const out = new Map<string, DeliverableLine>();
  if (soDocNos.length === 0) return out;
  const unlinkedDoLinesRead = measureStep(stepTimer, 'deliverable-unlinked', readUnlinkedDoLines(sb, soDocNos));
  const linkedDoLinesRead = readLinkedBySoNumber ? measureStep(stepTimer, 'deliverable-linked-by-so', readLinkedDoLinesBySoDoc(sb, soDocNos)) : undefined;
  const headersRead = eager(measureStep(stepTimer, 'deliverable-headers', chunkIn<{ doc_no: string; debtor_code: string | null; debtor_name: string | null }>([...new Set(soDocNos)], (batch, from, to) => sb.from('mfg_sales_orders').select('doc_no, debtor_code, debtor_name').in('doc_no', batch).order('doc_no').range(from, to))));

  const { data: soItems } = await measureStep(stepTimer, 'deliverable-so-lines', chunkIn<Record<string, unknown>>([...new Set(soDocNos)], (batch, from, to) => sb.from('mfg_sales_order_items')
    .select(
      'id, doc_no, debtor_code, debtor_name, item_code, item_group, description, description2, ' +
      'uom, qty, unit_price_sen, unit_cost_sen, discount_sen, variants, ' +
      'gap_inches, divan_height_inches, divan_price_sen, leg_height_inches, leg_price_sen, ' +
      'custom_specials, line_suffix, special_order_price_sen',
    )
    .in('doc_no', batch)
    .eq('cancelled', false)
    .order('line_no', { ascending: true, nullsFirst: false })
    .order('created_at')
    .order('id')
    .range(from, to)));
  /* A credit note's row is money on the order, not goods: nothing to deliver, and no SKU a DO could carry. */
  const rawLines = (soItems as Array<Record<string, unknown> & { id: string; doc_no: string; item_code: string; qty: number }>)
    .filter((l) => l.item_code !== 'RENO-CREDIT');
  if (rawLines.length === 0) return out;

  const headerDebtor = new Map<string, { code: string | null; name: string | null }>();
  {
    const { data: soHeads } = (await headersRead)();
    for (const h of soHeads) {
      headerDebtor.set(h.doc_no, { code: h.debtor_code ?? null, name: h.debtor_name ?? null });
    }
  }

  const orderByDoc = new Map<string, typeof rawLines>();
  for (const l of rawLines) {
    const arr = orderByDoc.get(l.doc_no) ?? [];
    arr.push(l);
    orderByDoc.set(l.doc_no, arr);
  }
  const lines = [...orderByDoc.values()].flatMap((docLines) =>
    orderSofaModuleRowsWithinBuilds(
      sortSoLinesByGroupRank(docLines, (r) => r.item_group as string | null | undefined),
    ),
  );
  const soItemIds = lines.map((l) => l.id);

  const { deliveredBySoItem, doLineToSoItem } = await netDeliveredBySoItem(
    sb, soDocNos, lines.map((l) => ({ id: l.id, docNo: l.doc_no, itemCode: l.item_code, qty: Number(l.qty ?? 0) })), { unlinkedDoLines: unlinkedDoLinesRead, linkedDoLines: linkedDoLinesRead }, stepTimer,
  );

  const returnedBySoItem = await readReturnedBySoItem(sb, doLineToSoItem, stepTimer);

  const seqByDoc = new Map<string, number>();
  for (const l of lines) {
    const qty = Number(l.qty ?? 0);
    const delivered = deliveredBySoItem.get(l.id) ?? 0;
    const returned = returnedBySoItem.get(l.id) ?? 0;
    const lineSeq = seqByDoc.get(l.doc_no) ?? 0;
    seqByDoc.set(l.doc_no, lineSeq + 1);
    out.set(l.id, {
      soItemId: l.id,
      docNo: l.doc_no,
      debtorCode: headerDebtor.get(l.doc_no)?.code ?? (l.debtor_code as string | null) ?? null,
      debtorName: headerDebtor.get(l.doc_no)?.name ?? (l.debtor_name as string | null) ?? null,
      itemCode: l.item_code as string,
      itemGroup: (l.item_group as string | null) ?? null,
      description: (l.description as string | null) ?? null,
      description2: (l.description2 as string | null) ?? null,
      uom: (l.uom as string | null) ?? null,
      qty,
      unitPriceSen: Number(l.unit_price_sen ?? 0),
      unitCostSen: Number(l.unit_cost_sen ?? 0),
      discountSen: Number(l.discount_sen ?? 0),
      variants: l.variants ?? null,
      gapInches: (l.gapInches ?? l.gap_inches ?? null) as number | null,
      divanHeightInches: (l.divanHeightInches ?? l.divan_height_inches ?? null) as number | null,
      divanPriceSen: Number(l.divanPriceSen ?? l.divan_price_sen ?? 0),
      legHeightInches: (l.legHeightInches ?? l.leg_height_inches ?? null) as number | null,
      legPriceSen: Number(l.legPriceSen ?? l.leg_price_sen ?? 0),
      customSpecials: l.customSpecials ?? l.custom_specials ?? null,
      lineSuffix: (l.lineSuffix ?? l.line_suffix ?? null) as string | null,
      specialOrderPriceSen: Number(l.specialOrderPriceSen ?? l.special_order_price_sen ?? 0),
      delivered,
      returned,
      remaining: qty - delivered + returned,
      lineSeq,
    });
  }
  return out;
}

export type SoLineDelivery = { doNumber: string; qty: number; status: string };
export async function soLineDeliveries(
  sb: any,
  soItemIds: string[],
): Promise<Map<string, SoLineDelivery[]>> {
  const out = new Map<string, SoLineDelivery[]>();
  if (soItemIds.length === 0) return out;
  const { data: doLines } = await sb
    .from('delivery_order_items')
    .select('so_item_id, qty, delivery_order_id')
    .in('so_item_id', soItemIds);
  const rows = (doLines ?? []) as Array<{ so_item_id: string | null; qty: number; delivery_order_id: string }>;
  const doIds = [...new Set(rows.map((r) => r.delivery_order_id).filter(Boolean))];
  if (doIds.length === 0) return out;
  const { data: dos } = await sb.from('delivery_orders').select('id, do_number, status').in('id', doIds);
  const doMeta = new Map<string, { doNumber: string; status: string }>();
  for (const d of (dos ?? []) as Array<{ id: string; do_number: string | null; status: string | null }>) {
    const st = (d.status ?? '').toUpperCase();
    if (!doCountsAsDelivered(d.status)) continue;
    doMeta.set(d.id, { doNumber: d.do_number ?? '—', status: st });
  }
  for (const r of rows) {
    if (!r.so_item_id) continue;
    const meta = doMeta.get(r.delivery_order_id);
    if (!meta) continue;
    const arr = out.get(r.so_item_id) ?? [];
    arr.push({ doNumber: meta.doNumber, qty: Number(r.qty ?? 0), status: meta.status });
    out.set(r.so_item_id, arr);
  }
  return out;
}

export type DoLineDownstream = { docNumber: string; docType: 'SI' | 'DR'; qty: number; status: string };
export async function doLineDownstream(
  sb: any,
  doItemIds: string[],
): Promise<Map<string, DoLineDownstream[]>> {
  const out = new Map<string, DoLineDownstream[]>();
  const ids = [...new Set(doItemIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return out;

  const [siLinesRes, drLinesRes] = await Promise.all([
    chunkIn<{ do_item_id: string | null; qty: number; sales_invoice_id: string }>(ids, (batch, from, to) =>
      sb.from('sales_invoice_items').select('do_item_id, qty, sales_invoice_id').in('do_item_id', batch).range(from, to)),
    chunkIn<{ do_item_id: string | null; qty_returned: number; delivery_return_id: string }>(ids, (batch, from, to) =>
      sb.from('delivery_return_items').select('do_item_id, qty_returned, delivery_return_id').in('do_item_id', batch).range(from, to)),
  ]);
  const siLines = siLinesRes.data;
  const drLines = drLinesRes.data;

  const siIds = [...new Set(siLines.map((r) => r.sales_invoice_id).filter(Boolean))];
  const drIds = [...new Set(drLines.map((r) => r.delivery_return_id).filter(Boolean))];
  const [siHeadRes, drHeadRes] = await Promise.all([
    siIds.length > 0
      ? chunkIn<{ id: string; invoice_number: string | null; status: string | null }>(siIds, (batch, from, to) =>
          sb.from('sales_invoices').select('id, invoice_number, status').in('id', batch).range(from, to))
      : Promise.resolve({ data: [] as Array<{ id: string; invoice_number: string | null; status: string | null }> }),
    drIds.length > 0
      ? chunkIn<{ id: string; return_number: string | null; status: string | null }>(drIds, (batch, from, to) =>
          sb.from('delivery_returns').select('id, return_number, status').in('id', batch).range(from, to))
      : Promise.resolve({ data: [] as Array<{ id: string; return_number: string | null; status: string | null }> }),
  ]);
  const siMeta = new Map<string, { docNumber: string; status: string }>();
  for (const s of siHeadRes.data as Array<{ id: string; invoice_number: string | null; status: string | null }>) {
    if ((s.status ?? '').toUpperCase() === 'CANCELLED') continue;
    siMeta.set(s.id, { docNumber: s.invoice_number ?? '—', status: (s.status ?? '').toUpperCase() });
  }
  const drMeta = new Map<string, { docNumber: string; status: string }>();
  for (const d of drHeadRes.data as Array<{ id: string; return_number: string | null; status: string | null }>) {
    if ((d.status ?? '').toUpperCase() === 'CANCELLED') continue;
    drMeta.set(d.id, { docNumber: d.return_number ?? '—', status: (d.status ?? '').toUpperCase() });
  }

  const push = (doItemId: string | null, entry: DoLineDownstream) => {
    if (!doItemId) return;
    const arr = out.get(doItemId) ?? [];
    arr.push(entry);
    out.set(doItemId, arr);
  };
  for (const r of siLines) {
    const meta = siMeta.get(r.sales_invoice_id);
    if (!meta) continue;
    push(r.do_item_id, { docNumber: meta.docNumber, docType: 'SI', qty: Number(r.qty ?? 0), status: meta.status });
  }
  for (const r of drLines) {
    const meta = drMeta.get(r.delivery_return_id);
    if (!meta) continue;
    push(r.do_item_id, { docNumber: meta.docNumber, docType: 'DR', qty: Number(r.qty_returned ?? 0), status: meta.status });
  }
  return out;
}

export async function soLineShippedSourcePos(
  sb: any,
  soItemIds: string[],
): Promise<Map<string, string[]>> {
  return soLineShippedSourcePosImpl(sb, soItemIds);
}

export type SoLifecycle = 'none' | 'delivered' | 'invoiced' | 'returned';
export async function computeSoLifecycle(
  sb: any,
  docNos: string[],
): Promise<Map<string, SoLifecycle>> {
  const out = new Map<string, SoLifecycle>();
  const ids = [...new Set(docNos.filter(Boolean))];
  if (ids.length === 0) return out;

  type Ev = { date: string; createdAt: string; kind: SoLifecycle };
  const events = new Map<string, Ev[]>();
  const push = (doc: string | null | undefined, ev: Ev) => {
    if (!doc) return;
    const arr = events.get(doc) ?? [];
    arr.push(ev);
    events.set(doc, arr);
  };

  const [doRes, siRes] = await Promise.all([
    sb.from('delivery_orders')
      .select('id, so_doc_no, do_date, created_at, status')
      .in('so_doc_no', ids)
      .neq('status', 'CANCELLED'),
    sb.from('sales_invoices')
      .select('id, so_doc_no, invoice_date, created_at, status')
      .in('so_doc_no', ids)
      .neq('status', 'CANCELLED'),
  ]);
  const siRows = (siRes.data ?? []) as Array<{ id?: string; so_doc_no: string | null; invoice_date: string | null; created_at: string | null }>;
  const siIds = siRows.map((s) => s.id).filter((x): x is string => !!x);
  const { data: billRows } = siIds.length
    ? await sb.from('reno_instalment_bills').select('sales_invoice_id').in('sales_invoice_id', siIds)
    : { data: [] };
  const progressBills = new Set(((billRows ?? []) as Array<{ sales_invoice_id: string | null }>).map((b) => b.sales_invoice_id));

  const doToSo = new Map<string, string>();
  for (const d of (doRes.data ?? []) as Array<{ id: string; so_doc_no: string | null; do_date: string | null; created_at: string | null }>) {
    if (d.so_doc_no) doToSo.set(d.id, d.so_doc_no);
    push(d.so_doc_no, { date: d.do_date ?? d.created_at ?? '', createdAt: d.created_at ?? '', kind: 'delivered' });
  }
  for (const s of siRows) {
    if (s.id && progressBills.has(s.id)) continue;
    push(s.so_doc_no, { date: s.invoice_date ?? s.created_at ?? '', createdAt: s.created_at ?? '', kind: 'invoiced' });
  }

  const doIds = [...doToSo.keys()];
  if (doIds.length > 0) {
    const { data: drRows } = await sb.from('delivery_returns')
      .select('delivery_order_id, return_date, created_at, status')
      .in('delivery_order_id', doIds)
      .neq('status', 'CANCELLED');
    for (const r of (drRows ?? []) as Array<{ delivery_order_id: string | null; return_date: string | null; created_at: string | null }>) {
      const so = r.delivery_order_id ? doToSo.get(r.delivery_order_id) : undefined;
      push(so, { date: r.return_date ?? r.created_at ?? '', createdAt: r.created_at ?? '', kind: 'returned' });
    }
  }

  const priority: Record<SoLifecycle, number> = { none: 0, delivered: 1, invoiced: 2, returned: 3 };
  for (const [doc, evs] of events) {
    let best: Ev | null = null;
    for (const ev of evs) {
      if (!best) { best = ev; continue; }
      const dc = normalizeEventDay(ev.date).localeCompare(normalizeEventDay(best.date));
      if (dc > 0) { best = ev; continue; }
      if (dc < 0) continue;
      const cc = ev.createdAt.localeCompare(best.createdAt);
      if (cc > 0) { best = ev; continue; }
      if (cc < 0) continue;
      if (priority[ev.kind] > priority[best.kind]) best = ev;
    }
    out.set(doc, best ? best.kind : 'none');
  }
  return out;
}

export type DoLifecycle = 'shipped' | 'invoiced' | 'returned';
export async function computeDoLifecycle(
  sb: any,
  doIds: string[],
): Promise<Map<string, DoLifecycle>> {
  const out = new Map<string, DoLifecycle>();
  const ids = [...new Set(doIds.filter(Boolean))];
  if (ids.length === 0) return out;

  type Ev = { date: string; createdAt: string; kind: DoLifecycle };
  const events = new Map<string, Ev[]>();
  const push = (doId: string | null | undefined, ev: Ev) => {
    if (!doId) return;
    const arr = events.get(doId) ?? [];
    arr.push(ev);
    events.set(doId, arr);
  };

  const [siRes, drRes] = await Promise.all([
    sb.from('sales_invoices')
      .select('delivery_order_id, invoice_date, created_at, status')
      .in('delivery_order_id', ids)
      .neq('status', 'CANCELLED'),
    sb.from('delivery_returns')
      .select('delivery_order_id, return_date, created_at, status')
      .in('delivery_order_id', ids)
      .neq('status', 'CANCELLED'),
  ]);
  for (const s of (siRes.data ?? []) as Array<{ delivery_order_id: string | null; invoice_date: string | null; created_at: string | null }>) {
    push(s.delivery_order_id, { date: s.invoice_date ?? s.created_at ?? '', createdAt: s.created_at ?? '', kind: 'invoiced' });
  }
  for (const r of (drRes.data ?? []) as Array<{ delivery_order_id: string | null; return_date: string | null; created_at: string | null }>) {
    push(r.delivery_order_id, { date: r.return_date ?? r.created_at ?? '', createdAt: r.created_at ?? '', kind: 'returned' });
  }

  const priority: Record<DoLifecycle, number> = { shipped: 0, invoiced: 1, returned: 2 };
  for (const id of ids) {
    const evs = events.get(id);
    if (!evs || evs.length === 0) { out.set(id, 'shipped'); continue; }
    let best: Ev | null = null;
    for (const ev of evs) {
      if (!best) { best = ev; continue; }
      const dc = normalizeEventDay(ev.date).localeCompare(normalizeEventDay(best.date));
      if (dc > 0) { best = ev; continue; }
      if (dc < 0) continue;
      const cc = ev.createdAt.localeCompare(best.createdAt);
      if (cc > 0) { best = ev; continue; }
      if (cc < 0) continue;
      if (priority[ev.kind] > priority[best.kind]) best = ev;
    }
    out.set(id, best ? best.kind : 'shipped');
  }
  return out;
}

export async function soCurrentDocNo(
  sb: any,
  docNos: string[],
): Promise<Map<string, string>> {
  const ids = [...new Set(docNos.filter(Boolean))];
  if (ids.length === 0) return new Map();

  const byKey = new Map<string, CurrentEvent[]>();
  const push = (doc: string | null | undefined, ev: CurrentEvent) => {
    if (!doc) return;
    const arr = byKey.get(doc) ?? [];
    arr.push(ev);
    byKey.set(doc, arr);
  };

  const [doRes, siRes] = await Promise.all([
    sb.from('delivery_orders')
      .select('id, so_doc_no, do_number, do_date, created_at, status')
      .in('so_doc_no', ids)
      .neq('status', 'CANCELLED'),
    sb.from('sales_invoices')
      .select('so_doc_no, invoice_number, invoice_date, created_at, status')
      .in('so_doc_no', ids)
      .neq('status', 'CANCELLED'),
  ]);

  const doToSo = new Map<string, string>();
  for (const d of (doRes.data ?? []) as Array<{ id: string; so_doc_no: string | null; do_number: string | null; do_date: string | null; created_at: string | null }>) {
    if (d.so_doc_no) doToSo.set(d.id, d.so_doc_no);
    push(d.so_doc_no, { date: d.do_date ?? d.created_at ?? '', createdAt: d.created_at ?? '', rank: 1, docNumber: d.do_number ?? '—' });
  }
  for (const s of (siRes.data ?? []) as Array<{ so_doc_no: string | null; invoice_number: string | null; invoice_date: string | null; created_at: string | null }>) {
    push(s.so_doc_no, { date: s.invoice_date ?? s.created_at ?? '', createdAt: s.created_at ?? '', rank: 2, docNumber: s.invoice_number ?? '—' });
  }

  const doIds = [...doToSo.keys()];
  if (doIds.length > 0) {
    const { data: drRows } = await sb.from('delivery_returns')
      .select('delivery_order_id, return_number, return_date, created_at, status')
      .in('delivery_order_id', doIds)
      .neq('status', 'CANCELLED');
    for (const r of (drRows ?? []) as Array<{ delivery_order_id: string | null; return_number: string | null; return_date: string | null; created_at: string | null }>) {
      const so = r.delivery_order_id ? doToSo.get(r.delivery_order_id) : undefined;
      push(so, { date: r.return_date ?? r.created_at ?? '', createdAt: r.created_at ?? '', rank: 3, docNumber: r.return_number ?? '—' });
    }
  }

  return currentDocNoByKey(byKey);
}

/* Live remaining-deliverable qty per SO line id (qty − delivered + returned),
   resolved straight from the SO item ids. Used by the write-path guards below
   so every DO-line create / add / qty-increase respects the SAME cap the
   line-level picker enforces — no back door. SO lines that no longer exist map
   to 0 (treat as nothing left to deliver). */

deliveryOrdersMfg.get('/', async (c) => {
  const sb = c.get('supabase');
  // Row-level "own / downline chain" scope (scm.staff uuids) — see lib/salesScope.ts.
  // Pass the REAL Houzs user id, NOT user.id (bridge-pinned staff uuid — was the non-admin 500).
  // view-all = scm.so.view_all permission OR a director position (Sales
  // Director / Super Admin / Finance Manager) via canViewAllSales.
  const canViewAll = canViewAllSales(c);
  const houzsUserId = c.get('houzsUser')?.id;
  if (!canViewAll && houzsUserId == null) {
    return c.json({ error: 'Your account is not linked to a Houzs user, so delivery orders cannot be shown — please contact IT.' }, 403);
  }
  const scopeIds = await resolveSalesScopeIds(sb, c.env, houzsUserId, canViewAll);

  const pageRaw = c.req.query('page');
  const paginate = pageRaw !== undefined && pageRaw !== '';

  let data: unknown = null;
  let error: { message: string } | null = null;
  let total = 0;
  let page = 0;
  let pageSize = 50;
  let statusCounts: Record<string, number> | undefined;
  let typeCounts: Record<string, number> | undefined;
  let countError: string | null = null;

  if (!paginate) {
    let q = sb.from('delivery_orders').select(HEADER).order('do_date', { ascending: false }).limit(500);
    q = scopeToCompany(q, c); // DO is a per-company document — never leak the other company's DOs.
    if (scopeIds) q = q.in('salesperson_id', scopeIds);
    const status = c.req.query('status'); if (status) q = q.eq('status', status);
    const res = await q;
    data = res.data;
    error = res.error;
  } else {
    page = Math.max(0, Math.trunc(Number(pageRaw)) || 0);
    const psRaw = Number(c.req.query('pageSize'));
    pageSize = Number.isFinite(psRaw) && psRaw > 0 ? Math.min(100, Math.max(1, Math.trunc(psRaw))) : 50;

    const listParams = await withSoRefDocNos(sb, c, readDoListParams((k) => c.req.query(k)));
    let q = filterDoList(orderDoList(fromDoList(sb, HEADER, { count: 'exact' }), listParams.sort), listParams, c, scopeIds);
    q = q.range(page * pageSize, page * pageSize + pageSize - 1);
    const res = await q;
    data = res.data;
    error = res.error;
    total = res.count ?? (res.data?.length ?? 0);

    /* Status counts mirror the FE filter-pill buckets (open / in_transit /
       delivered / cancelled) over the SAME scope filter but WITHOUT status /
       search / pagination. Scoped to the active company like the list, so the
       tab counts can't leak the other company's DO totals. */
    const countBase = () => {
      let cq = scopeToCompany(sb.from('delivery_orders').select('*', { count: 'exact', head: true }), c);
      if (scopeIds) cq = cq.in('salesperson_id', scopeIds);
      return cq;
    };
    const bucketNames = Object.keys(DO_STATUS_BUCKETS);
    const [allC, heldC, ...bucketC] = await Promise.all([
      countBase(),
      countBase().eq('on_hold', true),
      ...bucketNames.map((b) => countBase().in('status', DO_STATUS_BUCKETS[b])),
    ]);
    const counted = readStatusCounts(Object.fromEntries([
      ['all', allC], ['on_hold', heldC], ...bucketNames.map((b, i) => [b, bucketC[i]]),
    ]));
    if (counted.ok) statusCounts = counted.counts; else countError = counted.reason;
    const typeC = await Promise.all(DO_LIST_TYPES.map((t) => countBase().eq('do_list_type', t)));
    if (typeC.every((r) => !r.error)) typeCounts = Object.fromEntries(DO_LIST_TYPES.map((t, i) => [t, typeC[i].count ?? 0]));
  }
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (countError) return c.json({ error: 'status_counts_failed', reason: countError }, 500);

  const deliveryOrders = await buildDoListRows(sb, c, (data ?? []) as unknown as Array<{ id: string } & Record<string, unknown>>, DO_LIST_ROW_DEPS);
  if (paginate) {
    const withLines = await attachDoLines(sb, c, deliveryOrders);
    if (withLines.error) return c.json({ error: 'lines_read_failed', reason: withLines.error }, 500);
    return c.json({ deliveryOrders, total, page, pageSize, statusCounts, typeCounts });
  }
  return c.json({ deliveryOrders });
});

/* The Customer Name funnel's choices on the DO list (audit 20 Nov 2026): the DO's own names, under the list's company
   and sales scope, one column. It used to borrow the SO customer directory, which reads every SO with its totals.
   Static path, so registered before /:id. */
deliveryOrdersMfg.get('/customer-names', async (c) => {
  const sb = c.get('supabase');
  const canViewAll = canViewAllSales(c);
  const houzsUserId = c.get('houzsUser')?.id;
  if (!canViewAll && houzsUserId == null) {
    return c.json({ error: 'Your account is not linked to a Houzs user, so delivery orders cannot be shown — please contact IT.' }, 403);
  }
  const scopeIds = await resolveSalesScopeIds(sb, c.env, houzsUserId, canViewAll);
  const { names, error } = await readDistinctCustomerNames((from, to) => {
    let q = scopeToCompany(sb.from('delivery_orders').select('debtor_name').not('debtor_name', 'is', null), c);
    if (scopeIds) q = q.in('salesperson_id', scopeIds);
    return q.order('debtor_name').order('id').range(from, to);
  });
  if (error) return c.json({ error: 'load_failed', reason: error }, 500);
  return c.json({ names });
});

deliveryOrdersMfg.get('/deliverable-so-lines', async (c) => {
  const sb = c.get('supabase');

  const paged = c.req.query('docNos') ? null : parseDeliverablePageQuery(c.req.query());
  if (paged) {
    const picked: DeliverableLine[] = [];
    let cursor = paged.cursor;
    let more = true;
    for (let round = 0; round < MAX_ROUNDS && picked.length < paged.limit; round++) {
      const batch = await readCandidateDocs(sb, c, { after: cursor, q: paged.q, n: DOC_BATCH });
      if (batch.error) return c.json({ error: 'load_failed', reason: batch.error }, 500);
      if (batch.docs.length === 0) {
        more = batch.more;
        cursor = batch.scannedTo ?? cursor;
        if (!more) break;
        continue;
      }
      const remainingMap = await soDeliverableRemaining(sb, batch.docs);
      const open = [...remainingMap.values()].filter((l) => l.remaining > 0);
      const took = takeWholeOrders(batch.docs, open, paged.limit - picked.length);
      picked.push(...took.lines);
      cursor = took.more ? took.lastDoc : (batch.scannedTo ?? took.lastDoc);
      more = took.more || batch.more;
      if (!more) break;
    }
    await stampSoRefsCamel(sb, picked, (l) => l.docNo, (q) => scopeToAllowedCompanies(q, c), 'deliverable-so-lines');
    const notReadyPage = new Map((await findNotReadySoLines(sb, picked.map((l) => l.soItemId), activeCompanyId(c) ?? null)).map((n) => [n.soItemId, n]));
    return c.json({
      lines: picked.map((l) => ({ ...l, notReady: notReadyPage.get(l.soItemId) ?? null })),
      nextCursor: more ? cursor : null,
      pageSize: paged.limit,
    });
  }

  const docNosParam = c.req.query('docNos');
  let docNos: string[];
  if (docNosParam && docNosParam.trim()) {
    docNos = [...new Set(docNosParam.split(',').map((d) => d.trim()).filter(Boolean))];
  } else {
    /* Per-company: the SO picker must offer only the active company's orders.
       Unscoped, this listed every 2990 mirrored SO to a Houzs operator — the
       visible half of the cross-company conversion bug, and how the operator
       reached a 2990 SO from the Houzs Create-DO screen at all. */
    const { data: sos, error } = await paginateAll<{ doc_no: string; status: string }>((from, to) => scopeToCompany(sb
      .from('mfg_sales_orders')
      .select('doc_no, status')
      .neq('status', 'CANCELLED'), c)
      .order('doc_no', { ascending: false })
      .range(from, to));
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    docNos = ((sos ?? []) as Array<{ doc_no: string }>).map((s) => s.doc_no).filter(Boolean);
  }
  if (docNos.length === 0) return c.json({ lines: [] });

  const remainingMap = await soDeliverableRemaining(sb, docNos);
  const lines = [...remainingMap.values()].filter((l) => l.remaining > 0);
  await stampSoRefsCamel(sb, lines, (l) => l.docNo, (q) => scopeToAllowedCompanies(q, c), 'deliverable-so-lines');
  const notReady = new Map((await findNotReadySoLines(sb, lines.map((l) => l.soItemId), activeCompanyId(c) ?? null)).map((n) => [n.soItemId, n]));
  return c.json({ lines: lines.map((l) => ({ ...l, notReady: notReady.get(l.soItemId) ?? null })) });
});

/** Load a source SO header for conversion, scoped to the SOURCE company.
 *
 *  Shares its column list (SO_CONVERT_HEADER) with the preview
 *  GET /so-source/:docNo, so preview and commit cannot copy different fields.
 *
 *  Scoped to the SOURCE company, not the ACTIVE one: POST /from-sos legitimately
 *  runs across the switcher (the shared Delivery Planning queue), so an
 *  active-company predicate would hide the very document being converted.
 *  `sourceCompanyId` is the company the picked SO LINES resolved to, so header
 *  and lines can never come from two different books. REQUIRED, not optional, so
 *  an omitted scope does not compile; `undefined` is the UNRESOLVED sentinel
 *  (pre-migration rows) and degrades to no predicate, as elsewhere in
 *  companyScope.ts. */
async function loadSoHeaderForConversion(
  sb: ReturnType<typeof getSupabaseService>,
  docNo: string,
  sourceCompanyId: number | undefined,
): Promise<{ head: Record<string, unknown> | null; error: string | null }> {
  const q = sb
    .from('mfg_sales_orders')
    .select(SO_CONVERT_HEADER)
    .eq('doc_no', docNo);
  const { data, error } = await (sourceCompanyId != null ? scopeToCompanyId(q, sourceCompanyId) : q)
    .maybeSingle();
  if (error) return { head: null, error: error.message };
  return { head: (data as unknown as Record<string, unknown>) ?? null, error: null };
}

deliveryOrdersMfg.get('/so-source/:docNo', async (c) => {
  const sb = c.get('supabase');
  const docNo = c.req.param('docNo');
  if (!docNo) return c.json({ error: 'doc_no_required' }, 400);

  const { data: row, error } = await scopeToAllowedCompanies(
    sb.from('mfg_sales_orders').select(SO_CONVERT_HEADER).eq('doc_no', docNo),
    c,
  ).maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!row) {
    return c.json({ error: 'so_not_found', docNo }, 404);
  }
  const source = soHeaderToDoSource(row as unknown as Record<string, unknown>);
  const renoSite = renovationDoSiteFields(row as unknown as Record<string, unknown>);
  if (renoSite.venue) source.venue = renoSite.venue;
  if (renoSite.buildingType) source.buildingType = renoSite.buildingType;
  return c.json({ source, missing: missingSourceFields(source) });
});

deliveryOrdersMfg.get('/:id', async (c) => {
  const sb = c.get('supabase');
  const resolved = await resolveDocId(DELIVERY_ORDER_DOC, c.req.param('id'), (q) => scopeToCompany(q, c), sb);
  if (!resolved.ok) return c.json(resolved.body, resolved.status);
  const id = resolved.id;
  const [h, i] = await Promise.all([
    // Company-scoped (owner 2026-08-10 audit) — a bare uuid must not read
    // another company's delivery order.
    scopeToCompany(sb.from('delivery_orders').select(HEADER), c).eq('id', id).maybeSingle(),
    sb.from('delivery_order_items').select(ITEM).eq('delivery_order_id', id)
      .order('line_no', { ascending: true, nullsFirst: false })
      .order('created_at'),
  ]);
  if (h.error) return c.json({ error: 'load_failed', reason: h.error.message }, 500);
  if (!h.data) return c.json({ error: 'not_found' }, 404);
  /* Own/downline sales scope (lib/salesScope.ts) — mirror the list scope. A
     scoped seller must not read another salesperson's DO/finance by
     enumerating ids; out-of-scope → 404. Directors/view-all bypass.
     HEADER carries salesperson_id already. */
  {
    const sp = (h.data as { salesperson_id?: number | string | null }).salesperson_id;
    if (await salesDocOutOfScope(sb, c.env, c.get('houzsUser')?.id, canViewAllSales(c), sp)) {
      return c.json({ error: 'not_found' }, 404);
    }
  }
  {
    const proof = await productionProofKeys(sb, id);
    if (proof.length) {
      const head = h.data as unknown as { pod_photo_keys?: string[] | null; pod_r2_key?: string | null };
      head.pod_photo_keys = [...(head.pod_photo_keys?.length ? head.pod_photo_keys : head.pod_r2_key ? [head.pod_r2_key] : []), ...proof];
    }
  }
  const [{ count: drCount }, { count: siCount }] = await Promise.all([
    sb.from('delivery_returns')
      .select('id', { head: true, count: 'exact' })
      .eq('delivery_order_id', id)
      .neq('status', 'CANCELLED'),
    sb.from('sales_invoices')
      .select('id', { head: true, count: 'exact' })
      .eq('delivery_order_id', id)
      .neq('status', 'CANCELLED'),
  ]);
  const lifecycleByDo = await computeDoLifecycle(sb, [id]);
  const { data: crew } = await sb.from('delivery_order_crew')
    .select(crewSnapshotCols).eq('do_id', id).maybeSingle();
  const deliveryOrder = {
    ...(h.data as unknown as Record<string, unknown>),
    has_children: (drCount ?? 0) > 0 || (siCount ?? 0) > 0,
    lifecycle_state: lifecycleByDo.get(id) ?? 'shipped',
    crew: crew ?? null,
  };
  const rawItems = (i.data ?? []) as unknown as Array<{ id: string; so_item_id?: string | null } & Record<string, unknown>>;
  const headerWh = (h.data as { warehouse_id?: string | null }).warehouse_id ?? null;
  const [lineWh, downstreamMap, sourcePosByBucket] = await Promise.all([
    resolveDoLineWarehouses(sb, rawItems, headerWh, activeCompanyId(c)),
    doLineDownstream(sb, rawItems.map((it) => it.id)),
    resolveDoLineSources(sb, id),
  ]);
  const codeMap = await warehouseCodeMap(sb, [...lineWh.values()]);
  const racksByBucket = await resolveDoLineRacks(sb, rawItems, lineWh);
  const unresolvedSoIds = rawItems
    .filter((it) => {
      const vk = computeVariantKey(
        (it.item_group as string | null) ?? null,
        (it.variants as VariantAttrs | null) ?? null,
      );
      const trace = sourcePosByBucket.get(`${(it.item_code as string) ?? ''}::${vk}`);
      return !trace || (trace.pos.length === 0 && trace.adjQty <= 0);
    })
    .map((it) => (it.so_item_id as string | null) ?? null)
    .filter((x): x is string => Boolean(x));
  const boundPoBySoItem = unresolvedSoIds.length > 0
    ? await resolveExpectedBatchBySoItem(sb, unresolvedSoIds, { onMultiPo: 'latest' })
    : new Map<string, { poNumber: string }>();
  const lineSoItemIds = [...new Set(
    rawItems.map((it) => (it.so_item_id as string | null) ?? null).filter((x): x is string => !!x),
  )];
  const soDocBySoItem = new Map<string, string>();
  const soDeliveryByDoc = new Map<string, string | null>();
  if (lineSoItemIds.length > 0) {
    const { data: soItemRows } = await sb.from('mfg_sales_order_items')
      .select('id, doc_no').in('id', lineSoItemIds);
    for (const r of (soItemRows ?? []) as Array<{ id: string; doc_no: string | null }>) {
      if (r.doc_no) soDocBySoItem.set(r.id, r.doc_no);
    }
    const docNos = [...new Set([...soDocBySoItem.values()])];
    if (docNos.length > 0) {
      const { data: soHdrs } = await sb.from('mfg_sales_orders')
        .select('doc_no, customer_delivery_date, amended_delivery_date').in('doc_no', docNos);
      for (const h of (soHdrs ?? []) as Array<{ doc_no: string | null; customer_delivery_date: string | null; amended_delivery_date: string | null }>) {
        if (h.doc_no) soDeliveryByDoc.set(h.doc_no, effectiveSoDelivery(h));
      }
    }
  }
  const items = rawItems.map((it) => {
    const wid = lineWh.get(it.id) ?? null;
    const variantKey = computeVariantKey(
      (it.item_group as string | null) ?? null,
      (it.variants as VariantAttrs | null) ?? null,
    );
    const bucketKey = `${(it.item_code as string) ?? ''}::${variantKey}`;
    const rackKey = `${wid ?? ''}::${(it.item_code as string) ?? ''}::${variantKey}`;
    const trace = sourcePosByBucket.get(bucketKey) ?? { pos: [], adjQty: 0 };
    const ledgerPos = trace.pos;
    const boundPo = ledgerPos.length === 0 && trace.adjQty <= 0 && it.so_item_id
      ? (boundPoBySoItem.get(it.so_item_id as string)?.poNumber ?? null)
      : null;
    const exactRacks = racksByBucket.get(rackKey) ?? [];
    const racks = exactRacks.length > 0 || variantKey === ''
      ? exactRacks
      : (racksByBucket.get(`${wid ?? ''}::${(it.item_code as string) ?? ''}::`) ?? []);
    return {
      ...it,
      warehouse_id: wid,
      warehouse_code: wid ? (codeMap.get(wid) ?? null) : null,
      downstream: downstreamMap.get(it.id) ?? [],
      source_pos: ledgerPos.length > 0 ? [...ledgerPos] : (boundPo ? [boundPo] : []),
      source_adj: trace.adjQty > 0,
      racks: [...racks],
      so_doc_no: it.so_item_id ? (soDocBySoItem.get(it.so_item_id as string) ?? null) : null,
      so_delivery_date: it.so_item_id
        ? (soDeliveryByDoc.get(soDocBySoItem.get(it.so_item_id as string) ?? '') ?? null)
        : null,
    };
  });
  /* Finance gate — the DETAIL leaks cost/margin the same way the list did, so
     strip the header's DO_FINANCE_KEYS + every line's cost/margin for a
     non-finance caller (canViewScmFinance fails closed). Critical now that a
     scoped salesperson can open their own DOs (readInheritsFrom scm.sales.orders):
     they see the customer-facing DO but never cost or margin. */
  if (!canViewScmFinance(c)) {
    for (const k of DO_FINANCE_KEYS) delete (deliveryOrder as Record<string, unknown>)[k];
    for (const it of items) {
      for (const k of SO_ITEM_FINANCE_KEYS) delete (it as Record<string, unknown>)[k];
    }
  }
  await enrichLinesWithFabricSupplierCode(sb, c, items);
  return c.json({ deliveryOrder, items });
});

deliveryOrdersMfg.post('/', async (c) => {
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  const debtorName = (body.debtorName ?? body.customerName) as string | undefined;
  if (!debtorName) return c.json({ error: 'debtor_name_required' }, 400);
  let items = (body.items as Array<Record<string, unknown>> | undefined) ?? [];

  const sb = c.get('supabase'); const user = c.get('user');

  if (items.length > 0) {
    const codeCheck = await validateItemCodes(sb, items.map((it) => it.itemCode as string | null | undefined), activeCompanyId(c));
    if (!codeCheck.ok) return c.json(unknownItemCodeResponse(codeCheck.unknown), 409);
  }

  /* Read the SO link the client left out, BEFORE anything downstream resolves
     on it — the committed-SO check below, the remaining-qty guard, the batch
     commitments and buildItemRow all consult soItemId, and a null quietly turns
     every one of them into a no-op. See lib/derive-do-so-item-id. */
  {
    const linked = await fillMissingSoItemIds(sb, (body.soDocNo as string | null) ?? null, items);
    if (!linked.ok) return c.json({ error: linked.error, message: linked.message }, 400);
    /* THE GROUP IS THE SKU'S, AND IT IS DECIDED ONCE — docs/bugs/0524.
       `item_group` is not a label, it is the input to the stock bucket
       (shared/variant-key.ts), so a client that sends a blank or wrong one
       chooses which bucket this delivery checks AND deducts from. Rewritten
       here, above every reader: the stock check, the ship-commitment planner,
       the service/sofa guards and buildItemRow all read these same objects, so
       the answer they get cannot differ. #2660 closed the inbound half. */
    items = await resolveItemGroups(sb, linked.items, activeCompanyId(c) ?? null);
  }

  /* Audit gap #4 — the source SO must be committed (CONFIRMED or beyond) before a
     DO can ship against it. Check the header soDocNo AND every SO referenced by a
     line's soItemId (a line can carry an SO link without a header soDocNo). Purely
     manual/ad-hoc lines (no SO link at all) skip this — that path is unchanged. */
  {
    const refDocNos: Array<string | null | undefined> = [(body.soDocNo as string | undefined) ?? null];
    const lineSoItemIds = items
      .map((it) => it.soItemId as string | undefined)
      .filter((x): x is string => !!x);
    if (lineSoItemIds.length > 0) {
      const { data: lineSoRows } = await sb
        .from('mfg_sales_order_items').select('id, doc_no, item_code').in('id', lineSoItemIds);
      const soRows = (lineSoRows ?? []) as Array<{ id: string; doc_no: string | null; item_code: string | null }>;
      for (const r of soRows) refDocNos.push(r.doc_no);
      const idBad = lineLinkItemMismatch(
        items.filter((it) => it.soItemId).map((it) => ({ linkId: it.soItemId as string, itemCode: it.itemCode })),
        new Map(soRows.map((r) => [r.id, r.item_code])), { source: 'Sales Order line' });
      if (idBad) { markIdempotencyNoWrite(c); return c.json(idBad, 409); }
    }
    const offender = await firstUndeliverableSo(sb, refDocNos);
    if (offender) return c.json(soNotDeliverableResponse(offender), 409);

    /* CROSS-COMPANY GUARD — this create path stamps the ACTIVE company on the
       new DO (see the insert below), so converting another company's SO here
       would re-company the order: a 2990 SO shipped out as a HOUZS DO, moving
       2990's stock and revenue onto Houzs' books. The mirrored 2990 SO rows
       legitimately live in this database; claiming them as Houzs documents is
       what must not happen.

       Checked over the SAME refDocNos set as the deliverability guard above,
       so a cross-company SO reached only through a line's soItemId — with no
       header soDocNo at all — is caught too.

       POST /from-sos is deliberately NOT guarded this way: it serves the shared
       Delivery Planning queue and INHERITS the source SO's company onto the DO,
       its lines, its doc number, its warehouses, its audit row and its AutoCount
       book. THIS route stamps the ACTIVE company below, so for it a
       cross-company source really would re-company the order. */
    const soDocNos = [...new Set(refDocNos.filter((d): d is string => !!d))];
    if (soDocNos.length > 0) {
      const { data: soCoRows, error: soCoErr } = await sb
        .from('mfg_sales_orders').select('doc_no, company_id').in('doc_no', soDocNos);
      if (soCoErr) return c.json({ error: 'load_failed', reason: soCoErr.message }, 500);
      for (const r of (soCoRows ?? []) as Array<{ doc_no: string; company_id: number | null }>) {
        if (isCrossCompanySource(r.company_id, c)) {
          return c.json(crossCompanyConversionBlocked(r.doc_no, r.company_id, c), 409);
        }
      }
    }
  }

  if (!body.confirmNotReady && body.asDraft !== true) {
    const notReady = await findNotReadySoLines(sb, items.map((it) => String(it.soItemId ?? '')), activeCompanyId(c) ?? null);
    if (notReady.length > 0) { markIdempotencyNoWrite(c); return c.json(itemsNotReadyResponse(notReady), 409); }
  }

  const headerWarehouseId = (body.warehouseId as string | undefined) ?? null;
  const stockLines = items.map((it, idx) => ({
    lineRef: String(idx),
    soItemId: (it.soItemId as string | null) ?? null,
    itemCode: String(it.itemCode ?? ''),
    itemGroup: (it.itemGroup as string | null) ?? null,
    productName: (it.description as string | null) ?? null,
    variantKey: computeVariantKey((it.itemGroup as string | null) ?? null, (it.variants as VariantAttrs | null) ?? null),
    qty: Number(it.qty ?? 0),
  }));
  const lineWarehouses = await resolveDoLineWarehouses(
    sb,
    stockLines.map((l) => ({ id: l.lineRef, so_item_id: l.soItemId })),
    headerWarehouseId,
    activeCompanyId(c),
  );
  const shipWarehouseId = headerWarehouseId
    ?? primaryWarehouseOf([...lineWarehouses.values()])
    ?? (await defaultWarehouseId(sb, activeCompanyId(c)));
  let shortages: StockShortage[] = [];
  let commitments = new Map<string, ShipBinding>();
  if (items.length > 0 && shipWarehouseId) {
    shortages = await checkDoStockAvailability(sb, stockLines, headerWarehouseId, activeCompanyId(c));
    const plan = await resolveShipCommitments(
      sb,
      items.map((it, idx) => ({
        lineRef: String(idx),
        soItemId: (it.soItemId as string | null) ?? null,
        itemCode: String(it.itemCode ?? ''),
        itemGroup: (it.itemGroup as string | null) ?? null,
        variantKey: computeVariantKey((it.itemGroup as string | null) ?? null, (it.variants as VariantAttrs | null) ?? null),
        qty: Number(it.qty ?? 0),
      })),
      shipWarehouseId,
      shortages,
      activeCompanyId(c) ?? null,
    );
    if (plan.setConflicts.length > 0) {
      markIdempotencyNoWrite(c);
      return c.json(sofaSetPoSplitResponse(plan.setConflicts), 409);
    }
    commitments = plan.bindings;
    if (shortStockStops(shortages, body as { asDraft?: boolean; confirmShortStock?: boolean })) {
      markIdempotencyNoWrite(c);
      return c.json(shortStockResponse(shortages, bindingList(commitments)), 409);
    }
  }

  /* Remaining-qty guard (Wei Siang 2026-05-30) — any line that traces back to
     an SO line (soItemId set) may not push that SO line past its ordered qty.
     Mirrors the /from-sos picker's over_remaining gate so this create path
     can't become a back door. Ad-hoc lines (no soItemId) are uncapped. */
  {
    const additions = new Map<string, number>();
    for (const it of items) {
      const sid = it.soItemId as string | undefined;
      if (!sid) continue;
      additions.set(sid, (additions.get(sid) ?? 0) + Number(it.qty ?? 0));
    }
    if (additions.size > 0) {
      const remaining = await soRemainingByItemId(sb, [...additions.keys()]);
      for (const [sid, addQty] of additions) {
        const rem = remaining.get(sid) ?? 0;
        if (addQty > rem) {
          return c.json({
            error: 'over_remaining',
            message: `Pick qty ${addQty} exceeds remaining ${rem} on the linked Sales Order line.`,
            soItemId: sid, remaining: rem, requested: addQty,
          }, 409);
        }
      }
    }
  }

  /* The back door that guard leaves open (Wei Siang 2026-08-04). "Uncapped"
     above is only safe while an unlinked line means a genuinely ad-hoc item. It
     stopped being safe the moment someone typed an SO number into the header and
     added the order's OWN items by hand: the goods ship, the SO line's remaining
     never moves, and a second DO can ship them again. That is 2990-DO-2607-005 /
     2990-DO-2607-017 — the same pillow out twice, -2 on 13/07 and -2 on 23/07.
     Refuse an unlinked line only when the named SO already orders that item; a
     replacement part riding along on the same trip still passes. */
  {
    const unlinked = await findUnlinkedSoLines(sb, (body.soDocNo as string | null) ?? null,
      items.map((it, idx) => ({
        lineRef: String(idx),
        itemCode: String(it.itemCode ?? ''),
        qty: Number(it.qty ?? 0),
        soItemId: (it.soItemId as string | null) ?? null,
      })));
    const bad = unlinkedScanRefusal(unlinked, unlinkedSoLinesResponse);
    if (bad) { markIdempotencyNoWrite(c); return c.json(bad, 409); }
  }

  let dropShipped = false;
  if (items.length > 0) {
    const sofaOffenders = await findSofaLinesWithoutCompleteBatch(sb, items.map((it) => ({
      itemCode: String(it.itemCode ?? ''),
      itemGroup: (it.itemGroup as string | null) ?? null,
      soItemId: (it.soItemId as string | null) ?? null,
    })), activeCompanyId(c));
    if (sofaOffenders.length > 0) {
      const dropship = await buildDropshipOffenders(sb, sofaOffenders);
      const allHavePo = dropship.length > 0 && dropship.every((o) => !!o.poNumber);
      if (body.dropShip !== true || !allHavePo) {
        markIdempotencyNoWrite(c);
        return c.json(sofaNoCompleteBatchResponse(sofaOffenders, dropship), 409);
      }
      dropShipped = true;
    }
    const partial = await findIncompleteSofaSets(sb, items.map((it) => (it.soItemId as string | null) ?? null), activeCompanyId(c));
    if (partial.length > 0) {
      markIdempotencyNoWrite(c);
      return c.json(sofaIncompleteSetResponse(partial), 409);
    }
  }

  const phoneRaw = (body.phone as string | undefined) ?? null;
  const emPhoneRaw = (body.emergencyContactPhone as string | undefined) ?? null;
  const lineBranding = await doBrandingFromLines(sb, items.map((it) => ({
    itemCode: String(it.itemCode ?? ''), soItemId: (it.soItemId as string | null) ?? null,
  })), activeCompanyId(c) ?? null);

  const { data: header, error: hErr } = await insertWithDocNoRetry<{ id: string; do_number: string }>(
    () => nextNum(sb, c),
    (doNumber) => sb.from('delivery_orders').insert({
      warehouse_id: headerWarehouseId,
    company_id: activeCompanyId(c),
    do_number: doNumber,
    so_doc_no: (body.soDocNo as string) ?? null,
    debtor_code: (body.debtorCode as string) ?? null,
    debtor_name: debtorName,
    do_date: dateOrNull(body.doDate) ?? todayMyt(),
    expected_delivery_at: dateOrNull(body.expectedDeliveryAt) ?? dateOrNull(body.customerDeliveryDate),
    customer_delivery_date: dateOrNull(body.customerDeliveryDate),
    arrives_em_warehouse_date: dateOrNull(body.arrivesEmWarehouseDate),
    driver_id: (body.driverId as string) ?? null,
    driver_name: (body.driverName as string) ?? null,
    vehicle: (body.vehicle as string) ?? null,
    address1: (body.address1 as string) ?? null,
    address2: (body.address2 as string) ?? null,
    city: (body.city as string) ?? null,
    state: (body.state as string) ?? (body.customerState as string) ?? null,
    customer_state: (body.customerState as string) ?? (body.state as string) ?? null,
    customer_country: (body.customerCountry as string) ?? null,
    postcode: (body.postcode as string) ?? null,
    phone: phoneRaw ? (normalizePhone(phoneRaw) ?? phoneRaw) : null,
    salesperson_id: (body.salespersonId as string) ?? null,
    agent: (body.agent as string) ?? null,
    email: (body.email as string) ?? null,
    customer_type: (body.customerType as string) ?? null,
    building_type: (body.buildingType as string) ?? null,
    branding: lineBranding ?? (body.branding as string) ?? null,
    venue: (body.venue as string) ?? null,
    venue_id: (body.venueId as string) ?? null,
    ref: (body.ref as string) || (body.customerSoNo as string) || null,
    customer_so_no: (body.customerSoNo as string) ?? null,
    po_doc_no: (body.poDocNo as string) ?? null,
    sales_location: (body.salesLocation as string) ?? null,
    note: (body.note as string) ?? null,
    emergency_contact_name: (body.emergencyContactName as string) ?? null,
    emergency_contact_phone: emPhoneRaw ? (normalizePhone(emPhoneRaw) ?? emPhoneRaw) : null,
    emergency_contact_relationship: (body.emergencyContactRelationship as string) ?? null,
    currency: (body.currency as string) ?? 'MYR',
    status: (body.asDraft === true) ? 'DRAFT' : 'LOADED',
    is_dropship: dropShipped,
    notes: (body.notes as string) ?? null,
    created_by: user.id,
    }).select(HEADER).single(),
  );
  if (hErr) return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  const h = header as unknown as { id: string; do_number: string };

  if (items.length > 0) {
    const linePhotos = await loadCarriedSoLinePhotos(sb, items as Array<{ soItemId?: unknown }>, (q) => scopeToCompany(q, c));
    const rows = items.map((it, lineNo) => buildItemRow(h.id, it, lineNo, commitments.get(String(lineNo)) ?? null, linePhotos));
    const { error: iErr } = await sb.from('delivery_order_items').insert(stampCompany(rows, c));
    if (iErr) {
      await sb.from('delivery_orders').delete().eq('id', h.id);
      if (isSoLineOverDelivered(iErr)) return c.json({ error: 'race_conflict', message: 'Another operator just delivered overlapping qty from this Sales Order. Refresh and try again.', reason: iErr.message }, 409);
      return c.json({ error: 'items_insert_failed', reason: iErr.message }, 500);
    }
    await recomputeTotals(sb, h.id);
  }

  /* Audit gap #3 — post-insert race recheck on LINKED lines (mirrors the safe
     pattern already in /from-sos). The pre-insert remaining-qty guard above is
     read-before-write, so two concurrent creates on the same SO line could both
     pass and over-deliver. After inserting (and BEFORE any stock OUT), re-derive
     the live remaining for each SO-linked line and ROLL BACK the whole DO if any
     went negative. Ad-hoc (unlinked) lines are not tracked by soDeliverableRemaining,
     so they never trip this — the intentional manual-delivery path stays uncapped.
     Skipped for a DRAFT DO (its lines don't count toward remaining until Confirm). */
  if (body.asDraft !== true && items.length > 0) {
    const linkedSoItemIds = items
      .map((it) => it.soItemId as string | undefined)
      .filter((x): x is string => !!x);
    if (linkedSoItemIds.length > 0) {
      const recheck = await soRemainingByItemId(sb, linkedSoItemIds);
      const overcommitted = [...new Set(linkedSoItemIds)].filter((sid) => (recheck.get(sid) ?? 0) < 0);
      if (overcommitted.length > 0) {
        await sb.from('delivery_order_items').delete().eq('delivery_order_id', h.id);
        await sb.from('delivery_orders').delete().eq('id', h.id);
        return c.json({
          error: 'race_conflict',
          message: 'Another operator just delivered overlapping qty from this Sales Order. Refresh and try again.',
          conflicts: overcommitted,
        }, 409);
      }
    }
  }

  await recordDoCreate(sb, c.get('houzsUser'), activeCompanyId(c), h.id, items.length);

  let ac: AcEnqueueOutcome | null = null;
  if ((body.soDocNo as string | undefined) ?? null) {
    ac = (await enqueueConvert(sb, {
      companyId: activeCompanyId(c),
      op: 'so_to_do',
      from: { table: 'mfg_sales_orders', keyCol: 'doc_no', key: String(body.soDocNo) },
      to: { table: 'delivery_orders', keyCol: 'id', key: h.id },
      docType: 'DO',
      docNo: h.do_number,
      docId: h.id,
      createdBy: c.get('houzsUser')?.id ?? null,
    }));
  } else {
    await recordParentlessCreate(sb, {
      companyId: activeCompanyId(c),
      docType: 'DO',
      docNo: h.do_number,
      docId: h.id,
      missing: 'no source Sales Order',
      createdBy: c.get('houzsUser')?.id ?? null,
    });
  }

  /* A DO = goods shipped on creation → deduct stock now (idempotent: the
     existence check + the uq_inv_mov_do_source UNIQUE index — VERIFIED live,
     see deductInventoryForDo — mean this never double-deducts even if the
     status is later advanced). LEAK GUARD (DRAFT): a DRAFT DO has NOT shipped —
     skip the deduction AND the SO-delivered sync; both fire on Confirm. */
  let movementErrors: string[] = [];
  let emailNotice: string | null = null;
  if (body.asDraft !== true) {
    movementErrors = await deductInventoryForDo(sb, h.id, user.id);

    await syncSoDeliveredFromDo(sb, [(body.soDocNo as string) ?? null], user.id);

    emailNotice = await maybeSendDeliveryOrderEmail(sb, c.env, h.id);
  }

  const createSoDocNo = (body.soDocNo as string | null | undefined) ?? null;
  let soAmendMirrored: boolean | undefined;
  let soAmendMirrorError: string | undefined;
  if (createSoDocNo) {
    const createSoMirror: Record<string, unknown> = {};
    if (body.amendDateFromCustomer !== undefined) {
      createSoMirror.amend_date_from_customer = (body.amendDateFromCustomer === '' ? null : body.amendDateFromCustomer);
    }
    if (body.amendedDeliveryDate !== undefined) {
      createSoMirror.amended_delivery_date = (body.amendedDeliveryDate === '' ? null : body.amendedDeliveryDate);
    }
    if (body.amendReason !== undefined) {
      createSoMirror.amend_reason = (body.amendReason === '' ? null : body.amendReason);
    }
    if (Object.keys(createSoMirror).length > 0) {
      const emitMirrorAudit = await prepareSoAmendMirrorAudit(
        sb, createSoDocNo, createSoMirror,
        { id: user.id, name: (user.user_metadata as { name?: string } | undefined)?.name ?? null },
        `Delivery Order ${h.do_number ?? h.id}`,
      );
      const generation = await advanceSoGeneration(sb, createSoDocNo, createSoMirror);
      if (!generation.applied) {
        /* eslint-disable-next-line no-console */
        console.error('[so_amend_mirror] create-path conflict', { doId: h.id, soDocNo: createSoDocNo, reason: generation.reason });
        soAmendMirrorError = `so_${generation.reason}`;
      } else {
        soAmendMirrored = true;
        await emitMirrorAudit();
      }
    }
  }

  return c.json({
    id: h.id,
    doNumber: h.do_number,
    movementErrors: movementErrors.length ? movementErrors : undefined,
    emailNotice: emailNotice ?? undefined,
    so_amend_mirrored: soAmendMirrored,
    so_mirror_error: soAmendMirrorError, ...(ac?.problems.length ? { acNotSent: ac.problems } : {}),
  }, 201);
});

export const createDoFromSoLinesHandler = async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  /* company-scope: the only by-id write here is the ROLLBACK of the header this
     handler just inserted; the insert stamps the SOURCE company, so the id is
     not caller-supplied. */
  const sb = c.get('supabase'); const user = c.get('user');
  let body: { picks?: Array<{ soItemId?: string; qty?: number }>; confirmShortStock?: boolean; confirmNotReady?: boolean; warehouseId?: string; asDraft?: boolean; dropShip?: boolean };
  try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }

  const pickQtyById = new Map<string, number>();
  for (const p of (body.picks ?? [])) {
    if (!p || !p.soItemId) continue;
    const q = Number(p.qty ?? 0);
    if (!(q > 0)) continue;
    pickQtyById.set(p.soItemId, (pickQtyById.get(p.soItemId) ?? 0) + q);
  }
  if (pickQtyById.size === 0) return c.json({ error: 'picks_required' }, 400);

  const pickedIds = [...pickQtyById.keys()];
  /* SOURCE LOAD — WIDENED TO THE CALLER'S GRANTED COMPANIES, NOT NARROWED TO THE
     ACTIVE ONE. This is THE documented exception to "a conversion never crosses
     a company" (scm/lib/companyScope.ts, isCrossCompanySource): Delivery
     Planning is one SHARED queue across both companies, so a Houzs dispatcher
     converts a 2990 sales order every day. The rule the exception still honours
     is that the destination never CLAIMS the document — the DO it cuts is a 2990
     DO, under 2990's prefix, drawing 2990's stock. Everything below derives from
     `doCompanyId` for exactly that reason.

     scopeToAllowedCompanies, not "no predicate": a caller granted only Houzs
     still cannot reach a 2990 line, and the three-state sentinel applies as
     everywhere else (undefined -> no predicate so single-company Houzs is
     unchanged; [] -> nothing). Same widening, and the same reasoning, as the
     preview this screen loads from — GET /so-source/:docNo.

     company_id rides along because it is what the source company is RESOLVED
     from; without it the inherit below would have nothing to inherit. */
  const { data: pickedItemRows, error: pErr } = await scopeToAllowedCompanies(sb
    .from('mfg_sales_order_items')
    .select('id, doc_no, company_id')
    .in('id', pickedIds), c);
  if (pErr) return c.json({ error: 'load_failed', reason: pErr.message }, 500);
  const idToDoc = new Map<string, string>();
  const pickedRows = (pickedItemRows ?? []) as Array<{ id: string; doc_no: string; company_id: number | null }>;
  for (const r of pickedRows) idToDoc.set(r.id, r.doc_no);
  const missing = pickedIds.filter((id) => !idToDoc.has(id));
  if (missing.length > 0) return c.json({ error: 'so_item_not_found', missing }, 404);

  const docNos = [...new Set([...idToDoc.values()])];

  /* ── THE SOURCE COMPANY, RESOLVED ONCE ───────────────────────────────────────
     Read from the picked SO LINES — the only place ids enter this handler — and
     used for EVERY company-derived decision below: the header read, the sofa
     guards, the warehouse resolution, the stock check, the doc-number prefix,
     the header stamp, the line stamps, the audit row and the AutoCount book.

     Mixing it with `activeCompanyId(c)` checks a 2990 order against HOUZS
     warehouses and HOUZS's catalogue, and stamps its lines HOUZS under a 2990
     header.

     THREE STATES, the same sentinel as allowedCompanyIds:
      · exactly one company across the picks -> that is the source company;
      · a NULL company_id anywhere (pre-migration row) -> UNRESOLVED, degrade to
        the active company;
      · more than one company -> REFUSED. One delivery order posts to ONE set of
        books, so a mixed pick has no correct stamp, prefix or warehouse. The
        picker cannot produce it (one customer, one company). */
  const sourceCompanies = new Set<number>();
  let sourceCompanyMissing = false;
  for (const r of pickedRows) {
    const n = Number(r.company_id);
    if (r.company_id == null || !Number.isInteger(n) || n <= 0) sourceCompanyMissing = true;
    else sourceCompanies.add(n);
  }
  if (sourceCompanies.size > 1) {
    const codes = companyCodeMap(c);
    return c.json({
      error: 'mixed_source_companies',
      message: 'These Sales Order lines belong to different companies. One Delivery Order can only ship one company\'s orders.',
      companies: [...sourceCompanies].map((id) => codes.get(id) ?? String(id)),
    }, 400);
  }
  const sourceCompanyId: number | undefined =
    (!sourceCompanyMissing && sourceCompanies.size === 1) ? [...sourceCompanies][0] : undefined;
  const doCompanyId = sourceCompanyId ?? activeCompanyId(c);

  /* Audit gap #4 — every source SO must be committed (CONFIRMED or beyond) before
     its lines can ship into a DO. Blocks a DRAFT / ON_HOLD / CANCELLED SO. */
  {
    const offender = await firstUndeliverableSo(sb, docNos);
    if (offender) return c.json(soNotDeliverableResponse(offender), 409);
  }

  const remainingMap = await soDeliverableRemaining(sb, docNos);

  const custKey = (l: DeliverableLine): string =>
    (l.debtorCode && l.debtorCode.trim())
      ? `code:${l.debtorCode.trim().toUpperCase()}`
      : `name:${(l.debtorName ?? '').trim().toUpperCase()}`;
  const customers = new Set<string>();
  const customerNames = new Set<string>();
  for (const id of pickedIds) {
    const line = remainingMap.get(id);
    if (!line) return c.json({ error: 'so_item_not_found', missing: [id] }, 404);
    customers.add(custKey(line));
    customerNames.add(line.debtorName ?? line.debtorCode ?? '(none)');
  }
  if (customers.size > 1) {
    return c.json({
      error: 'mixed_customers',
      message: 'All picked Sales Order lines must belong to the same customer to combine into one Delivery Order.',
      customers: [...customerNames],
    }, 400);
  }

  for (const id of pickedIds) {
    const line = remainingMap.get(id)!;
    const qty = pickQtyById.get(id)!;
    if (qty < 1 || qty > line.remaining) {
      return c.json({
        error: 'over_remaining',
        message: `${line.itemCode} on ${line.docNo}: pick qty ${qty} exceeds remaining ${line.remaining}.`,
        soItemId: id,
        docNo: line.docNo,
        itemCode: line.itemCode,
        remaining: line.remaining,
        requested: qty,
      }, 409);
    }
  }

  const sortedPicks = pickedIds
    .map((id) => remainingMap.get(id)!)
    .sort((a, b) => a.docNo.localeCompare(b.docNo) || (a.lineSeq - b.lineSeq) || a.soItemId.localeCompare(b.soItemId));
  const firstSoDocNo = sortedPicks[0]!.docNo;
  {
    const unknownCodes = await unknownProductCodeRefusal(sb, sortedPicks.map((l) => ({ code: l.itemCode })), doCompanyId);
    if (unknownCodes) return c.json(unknownCodes, 409);
  }

  let dropShipped = false;
  {
    const sofaOffenders = await findSofaLinesWithoutCompleteBatch(sb, sortedPicks.map((line) => ({
      itemCode: line.itemCode,
      itemGroup: line.itemGroup ?? null,
      soItemId: line.soItemId,
    })), doCompanyId);
    if (sofaOffenders.length > 0) {
      const dropship = await buildDropshipOffenders(sb, sofaOffenders);
      const allHavePo = dropship.length > 0 && dropship.every((o) => !!o.poNumber);
      if (body.dropShip !== true || !allHavePo) {
        markIdempotencyNoWrite(c);
        return c.json(sofaNoCompleteBatchResponse(sofaOffenders, dropship), 409);
      }
      dropShipped = true;
    }
    const partial = await findIncompleteSofaSets(sb, sortedPicks.map((line) => line.soItemId), doCompanyId);
    if (partial.length > 0) {
      markIdempotencyNoWrite(c);
      return c.json(sofaIncompleteSetResponse(partial), 409);
    }
  }

  if (!body.confirmNotReady && !body.asDraft) {
    const notReady = await findNotReadySoLines(sb, sortedPicks.map((line) => line.soItemId), doCompanyId ?? null);
    if (notReady.length > 0) { markIdempotencyNoWrite(c); return c.json(itemsNotReadyResponse(notReady), 409); }
  }

  const headerWarehouseId = (body.warehouseId as string | undefined) ?? null;
  const stockLines = sortedPicks.map((line) => ({
    lineRef: line.soItemId,
    soItemId: line.soItemId,
    itemCode: line.itemCode,
    itemGroup: line.itemGroup ?? null,
    productName: line.description,
    variantKey: computeVariantKey(line.itemGroup ?? null, (line.variants as VariantAttrs | null) ?? null),
    qty: pickQtyById.get(line.soItemId) ?? 0,
  }));
  const lineWarehouses = await resolveDoLineWarehouses(
    sb,
    stockLines.map((l) => ({ id: l.lineRef, so_item_id: l.soItemId })),
    headerWarehouseId,
    doCompanyId,
  );
  const shipWarehouseId = headerWarehouseId
    ?? primaryWarehouseOf([...lineWarehouses.values()])
    ?? (await defaultWarehouseId(sb, doCompanyId));
  const lineWarehouseIds = [...new Set(lineWarehouses.values())];
  const storedWarehouseId = headerWarehouseId ?? (lineWarehouseIds.length === 1 ? lineWarehouseIds[0]! : null);
  const shortages: StockShortage[] = await checkDoStockAvailability(
    sb, stockLines, headerWarehouseId, doCompanyId,
  );

  const commitmentPlan = await resolveShipCommitments(
    sb,
    sortedPicks.map((line) => ({
      lineRef: line.soItemId,
      soItemId: line.soItemId,
      itemCode: line.itemCode,
      itemGroup: line.itemGroup ?? null,
      variantKey: computeVariantKey(line.itemGroup ?? null, (line.variants as VariantAttrs | null) ?? null),
      qty: pickQtyById.get(line.soItemId) ?? 0,
    })),
    shipWarehouseId ?? null,
    shortages,
    doCompanyId ?? null,
  );
  if (commitmentPlan.setConflicts.length > 0) {
    markIdempotencyNoWrite(c);
    return c.json(sofaSetPoSplitResponse(commitmentPlan.setConflicts), 409);
  }
  const commitments = commitmentPlan.bindings;
  if (shortStockStops(shortages, body)) {
    markIdempotencyNoWrite(c);
    return c.json(shortStockResponse(shortages, bindingList(commitments)), 409);
  }

  const loaded = await loadSoHeaderForConversion(sb, firstSoDocNo, sourceCompanyId);
  if (loaded.error) return c.json({ error: 'load_failed', reason: loaded.error }, 500);
  if (!loaded.head) return c.json({ error: 'not_found' }, 404);
  const head = loaded.head;
  const renoSite = renovationDoSiteFields(head);
  const lineBranding = await doBrandingFromLines(sb, sortedPicks.map((l) => ({ itemCode: l.itemCode, soItemId: l.soItemId })), doCompanyId ?? null);

  const doAddress2 = (head.address2 as string | null)
    ?? ([head.address3, head.address4].filter(Boolean).join(', ') || null);
  const phoneRaw = head.phone as string | null;
  const emPhoneRaw = head.emergency_contact_phone as string | null;
  const today = todayMyt();

  const srcCode = doCompanyId != null ? companyCodeMap(c).get(Number(doCompanyId)) : undefined;
  const srcPrefix = srcCode != null ? docPrefixForCode(srcCode) : undefined;

  const { data: doHeader, error: hErr } = await insertWithDocNoRetry<{ id: string; do_number: string }>(
    () => nextNum(sb, c, srcPrefix),
    (doNumber) => sb.from('delivery_orders').insert({
      warehouse_id: storedWarehouseId,
    /* multi-company: INHERIT the source SO's company (doCompanyId), which on this
       route can differ from the active one — a 2990 order converted while
       browsing as Houzs stays a 2990 delivery order on 2990's books, drawing
       2990's stock. The DO LINES below stamp the SAME value, so header and lines
       cannot disagree. */
    company_id: doCompanyId,
    do_number: doNumber,
    so_doc_no: firstSoDocNo,
    debtor_code: (head.debtor_code as string | null) ?? null,
    debtor_name: (head.debtor_name as string | null) ?? null,
    do_date: (head.customer_delivery_date as string | null) ?? today,
    expected_delivery_at: (head.customer_delivery_date as string | null) ?? today,
    customer_delivery_date: (head.customer_delivery_date as string | null) ?? today,
    address1: (head.address1 as string | null) ?? null,
    address2: doAddress2,
    city: (head.city as string | null) ?? null,
    state: (head.customer_state as string | null) ?? null,
    customer_state: (head.customer_state as string | null) ?? null,
    customer_country: (head.customer_country as string | null) ?? null,
    postcode: (head.postcode as string | null) ?? null,
    phone: phoneRaw ? (normalizePhone(phoneRaw) ?? phoneRaw) : null,
    salesperson_id: (head.salesperson_id as string | null) ?? null,
    agent: (head.agent as string | null) ?? null,
    email: (head.email as string | null) ?? null,
    customer_type: (head.customer_type as string | null) ?? null,
    building_type: renoSite.buildingType ?? (head.building_type as string | null) ?? null,
    branding: lineBranding ?? (head.branding as string | null) ?? null,
    venue: renoSite.venue ?? (head.venue as string | null) ?? null,
    venue_id: (head.venue_id as string | null) ?? null,
    ref: docNos.length > 1
      ? `Merged from ${[...docNos].sort().join(', ')}`
      : ((head.ref as string | null) ?? null),
    sales_location: (head.sales_location as string | null) ?? null,
    emergency_contact_name: (head.emergency_contact_name as string | null) ?? null,
    emergency_contact_phone: emPhoneRaw ? (normalizePhone(emPhoneRaw) ?? emPhoneRaw) : null,
    emergency_contact_relationship: (head.emergency_contact_relationship as string | null) ?? null,
    currency: (head.currency as string | null) ?? 'MYR',
    status: (body.asDraft === true) ? 'DRAFT' : 'LOADED',
    is_dropship: dropShipped,
    created_by: user.id,
    }).select('id, do_number').single(),
  );
  if (hErr) return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  const dh = doHeader as unknown as { id: string; do_number: string };

  const linePhotos = await loadCarriedSoLinePhotos(sb, sortedPicks, (q) => scopeToAllowedCompanies(q, c));
  const doRows = sortedPicks.map((line, lineNo) => {
    const qty = pickQtyById.get(line.soItemId)!;
    const unit = line.unitPriceSen;
    /* Conts C5: the pick carries ITS share of the SO line's discount, not the
       whole discount on every partial delivery (shared/line-discount-share.ts). */
    const discount = lineDiscountShare(line.discountSen, line.qty, line.qty - line.remaining, qty);
    const unitCost = line.unitCostSen;
    const lineTotal = Math.max(0, (qty * unit) - discount);
    const lineCost = qty * unitCost;
    const itemGroup = line.itemGroup;
    const variants = line.variants ?? null;
    return {
      delivery_order_id: dh.id,
      line_no: lineNo,
      so_item_id: line.soItemId,
      photo_urls: carriedPhotoUrls(linePhotos, line.soItemId),
      item_code: line.itemCode,
      item_group: itemGroup,
      description: line.description ?? null,
      description2: buildVariantSummary(String(itemGroup ?? ''), (variants as Record<string, unknown> | null) ?? null) || line.description2 || null,
      uom: line.uom ?? 'UNIT',
      qty,
      m3_milli: 0,
      unit_price_sen: unit,
      discount_sen: discount,
      line_total_sen: lineTotal,
      unit_cost_sen: unitCost,
      line_cost_sen: lineCost,
      line_margin_sen: lineTotal - lineCost,
      variants,
      line_delivery_date: (head.customer_delivery_date as string | null) ?? null,
      gap_inches: line.gapInches ?? null,
      divan_height_inches: line.divanHeightInches ?? null,
      divan_price_sen: line.divanPriceSen ?? 0,
      leg_height_inches: line.legHeightInches ?? null,
      leg_price_sen: line.legPriceSen ?? 0,
      custom_specials: line.customSpecials ?? null,
      line_suffix: line.lineSuffix ?? null,
      special_order_price_sen: line.specialOrderPriceSen ?? 0,
      committed_po_batch_no: commitments.get(line.soItemId)?.poNumber ?? null,
      committed_variant_key: commitments.has(line.soItemId)
        ? (commitments.get(line.soItemId)?.variantKey ?? '') : null,
      committed_batch_strict: commitments.get(line.soItemId)?.strictBatch === true,
      /* The SAME value the header inherited. NOT stampCompany: that stamps the
         ACTIVE company by contract, which is wrong on the one route whose
         document may belong to the other one. Omitted when unresolved. */
      ...(doCompanyId != null ? { company_id: doCompanyId } : {}),
    };
  });
  const { error: iErr } = await sb.from('delivery_order_items').insert(doRows);
  if (iErr) {
    await sb.from('delivery_orders').delete().eq('id', dh.id);
    if (isSoLineOverDelivered(iErr)) return c.json({ error: 'race_conflict', message: 'Another operator just converted overlapping qty from this Sales Order. Refresh the picker and try again.', reason: iErr.message }, 409);
    return c.json({ error: 'items_insert_failed', reason: iErr.message }, 500);
  }

  /* Edge #E — race-condition guard. The Phase B over_remaining check above is
     read-before-write, so two parallel converts on the same SO line could both
     pass and over-allocate. After inserting, re-derive remaining for the picked
     SO lines and ROLLBACK (delete the just-created DO) when any line has gone
     negative. Cheap belt-and-suspenders on top of the front-end's optimism. */
  {
    const recheck = await soDeliverableRemaining(sb, docNos);
    const overcommitted = pickedIds
      .map((sid) => recheck.get(sid))
      .filter((l): l is DeliverableLine => l !== undefined && l.remaining < 0);
    if (overcommitted.length > 0) {
      await sb.from('delivery_order_items').delete().eq('delivery_order_id', dh.id);
      await sb.from('delivery_orders').delete().eq('id', dh.id);
      return c.json({
        error: 'race_conflict',
        message: 'Another operator just converted overlapping qty from this Sales Order. Refresh the picker and try again.',
        conflicts: overcommitted.map((l) => ({ docNo: l.docNo, itemCode: l.itemCode, remaining: l.remaining })),
      }, 409);
    }
  }

  await recomputeTotals(sb, dh.id);

  await recordDoCreate(
    sb, c.get('houzsUser'), doCompanyId, dh.id, doRows.length,
    `Converted from Sales Order${docNos.length === 1 ? '' : 's'} ${docNos.join(', ')}`,
  );

  /* companyId picks the AutoCount BOOK the transfer is written into, and gates
     it on that company's writeback flag. A 2990 DO belongs in 2990's book
     whoever converted it, so this is the document's company, not the active one. */
  const mergeAc = docNos.length ? await enqueueConvert(sb, {
      companyId: doCompanyId,
      op: 'so_to_do',
      from: docNos.map((n) => ({ table: 'mfg_sales_orders' as const, keyCol: 'doc_no', key: n })),
      to: { table: 'delivery_orders', keyCol: 'id', key: dh.id },
      docType: 'DO',
      docNo: dh.do_number,
      docId: dh.id,
      createdBy: c.get('houzsUser')?.id ?? null,
  }) : null;

  let movementErrors: string[] = [];
  let emailNotice: string | null = null;
  if (body.asDraft !== true) {
    movementErrors = await deductInventoryForDo(sb, dh.id, user.id);

    await syncSoDeliveredFromDo(sb, [...docNos], user.id);

    emailNotice = await maybeSendDeliveryOrderEmail(sb, c.env, dh.id);
  }

  return c.json({
    id: dh.id,
    doNumber: dh.do_number,
    movementErrors: movementErrors.length ? movementErrors : undefined,
    emailNotice: emailNotice ?? undefined,
    ...(mergeAc?.problems.length ? { acNotSent: mergeAc.problems } : {}),
  }, 201);
};
deliveryOrdersMfg.post('/from-sos', createDoFromSoLinesHandler);

deliveryOrdersMfg.put('/:id/crew', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const user = c.get('user');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }

  /* Per-company write (DO header + crew upsert). Service-role bypasses RLS, so `id`
     alone was the boundary. 404 not 403 on purpose — "exists, but not yours" leaks. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: doRow, error: doErr } = await scopeToCompanyId(sb.from('delivery_orders')
    .select('id, company_id, do_number, status').eq('id', id), co.companyId).maybeSingle();
  if (doErr) return c.json({ error: 'load_failed', reason: doErr.message }, 500);
  if (!doRow) return c.json(NOT_THIS_COMPANY, 404);
  const { data: crewBeforeRow } = await sb.from('delivery_order_crew')
    .select('driver_1_id, driver_2_id, helper_1_id, helper_2_id, lorry_id, driver_1_name, driver_2_name, helper_1_name, helper_2_name, lorry_plate')
    .eq('do_id', id).maybeSingle();
  const crewBefore = (crewBeforeRow ?? {}) as Record<string, unknown>;

  const { driver1Id, driver2Id, helper1Id, helper2Id, lorryId } = resolveCrewSeats(body, crewBefore);

  const driverIds = [...new Set([driver1Id, driver2Id].filter((x): x is string => !!x))];
  const helperIds = [...new Set([helper1Id, helper2Id].filter((x): x is string => !!x))];

  type DriverRow = { id: string; name?: string | null; ic_number?: string | null; phone?: string | null; vehicle?: string | null };
  type HelperRow = { id: string; name?: string | null; contact?: string | null; ic_number?: string | null };
  type LorryRow  = { id: string; plate?: string | null };

  const driverById = new Map<string, DriverRow>();
  const helperById = new Map<string, HelperRow>();

  const [driverRes, helperRes, lorryRes] = await Promise.all([
    driverIds.length > 0
      ? sb.from('drivers').select('id, name, ic_number, phone, vehicle').in('id', driverIds)
      : Promise.resolve({ data: [] as DriverRow[] }),
    helperIds.length > 0
      ? sb.from('helpers').select('id, name, contact, ic_number').in('id', helperIds)
      : Promise.resolve({ data: [] as HelperRow[] }),
    lorryId
      ? sb.from('lorries').select('id, plate').eq('id', lorryId).maybeSingle()
      : Promise.resolve({ data: null as LorryRow | null }),
  ]);
  for (const d of (driverRes.data ?? []) as DriverRow[]) driverById.set(d.id, d);
  for (const h of (helperRes.data ?? []) as HelperRow[]) helperById.set(h.id, h);
  const lorry = (lorryRes.data ?? null) as LorryRow | null;

  const d1 = driver1Id ? driverById.get(driver1Id) ?? null : null;
  const d2 = driver2Id ? driverById.get(driver2Id) ?? null : null;
  const h1 = helper1Id ? helperById.get(helper1Id) ?? null : null;
  const h2 = helper2Id ? helperById.get(helper2Id) ?? null : null;

  const now = new Date().toISOString();
  const doCompanyId = (doRow as { company_id?: number | null }).company_id ?? activeCompanyId(c);
  const crewRow = {
    ...(doCompanyId != null ? { company_id: doCompanyId } : {}),
    do_id: id,
    driver_1_id: driver1Id, driver_2_id: driver2Id,
    helper_1_id: helper1Id, helper_2_id: helper2Id,
    lorry_id: lorryId,
    driver_1_name: d1?.name ?? null, driver_1_ic: d1?.ic_number ?? null, driver_1_contact: d1?.phone ? (normalizePhone(d1.phone) ?? d1.phone) : null,
    driver_2_name: d2?.name ?? null, driver_2_ic: d2?.ic_number ?? null, driver_2_contact: d2?.phone ? (normalizePhone(d2.phone) ?? d2.phone) : null,
    helper_1_name: h1?.name ?? null, helper_1_contact: h1?.contact ? (normalizePhone(h1.contact) ?? h1.contact) : null,
    helper_2_name: h2?.name ?? null, helper_2_contact: h2?.contact ? (normalizePhone(h2.contact) ?? h2.contact) : null,
    lorry_plate: lorry?.plate ?? null,
    assigned_by: user.id,
    updated_at: now,
  };

  const { data: crew, error: crewErr } = await sb.from('delivery_order_crew')
    .upsert(crewRow, { onConflict: 'do_id' })
    .select(crewSnapshotCols).maybeSingle();
  if (crewErr) {
    /* DEAD BRANCH, here and at every other 42501 site in this file. 42501 is
       Postgres permission-denied (RLS), and RLS cannot fire here: mig 0061
       enabled it with NO policies, and the SCM client is the SERVICE-ROLE client
       (db/supabase.ts getSupabaseService), which bypasses RLS. Do NOT read this
       as a permission check or as scoping — the only boundary is this route's
       own predicate. */
    if (crewErr.code === '42501') return c.json({ error: 'forbidden', reason: crewErr.message }, 403);
    return c.json({ error: 'crew_save_failed', reason: crewErr.message }, 500);
  }

  await scopeToCompanyId(sb.from('delivery_orders').update({
    driver_id: driver1Id,
    driver_name: d1?.name ?? null,
    vehicle: d1?.vehicle ?? lorry?.plate ?? null,
    updated_at: now,
  }).eq('id', id), co.companyId);

  {
    const crewChanges = compactChanges([
      fieldChange('driver1', crewBefore.driver_1_name ?? crewBefore.driver_1_id ?? null, d1?.name ?? driver1Id),
      fieldChange('driver2', crewBefore.driver_2_name ?? crewBefore.driver_2_id ?? null, d2?.name ?? driver2Id),
      fieldChange('helper1', crewBefore.helper_1_name ?? crewBefore.helper_1_id ?? null, h1?.name ?? helper1Id),
      fieldChange('helper2', crewBefore.helper_2_name ?? crewBefore.helper_2_id ?? null, h2?.name ?? helper2Id),
      fieldChange('lorry', crewBefore.lorry_plate ?? crewBefore.lorry_id ?? null, lorry?.plate ?? lorryId),
    ]);
    if (crewChanges.length > 0) {
      const head = doRow as { do_number?: string | null; status?: string | null };
      await recordEntityAudit(sb, {
        entityType: 'DELIVERY_ORDER',
        entityId: id,
        entityDocNo: head.do_number ?? null,
        action: 'UPDATE',
        actor: c.get('houzsUser'),
        companyId: doCompanyId,
        statusSnapshot: head.status ?? null,
        note: 'Delivery crew assigned',
        fieldChanges: crewChanges,
      });
    }
  }

  const tripSync = await propagateDoCrewToTrip(sb, id, { driver1Id, driver2Id, helper1Id, helper2Id, lorryId }, user.id)
    .then(() => null, (e: Error) => String(e.message).slice(0, 160));
  return c.json({ crew, ...(tripSync ? { tripSyncError: tripSync } : {}) });
});

deliveryOrdersMfg.patch('/:id', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id');
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }

  const map: Array<[string, string]> = [
    ['debtorCode', 'debtor_code'], ['debtorName', 'debtor_name'], ['agent', 'agent'],
    ['salesLocation', 'sales_location'], ['ref', 'ref'], ['poDocNo', 'po_doc_no'],
    ['venue', 'venue'], ['venueId', 'venue_id'], ['branding', 'branding'],
    ['address1', 'address1'], ['address2', 'address2'],
    ['city', 'city'], ['state', 'state'], ['postcode', 'postcode'], ['phone', 'phone'],
    ['note', 'note'], ['notes', 'notes'],
    ['soDate', 'do_date'], ['doDate', 'do_date'], ['currency', 'currency'],
    ['customerState', 'customer_state'], ['customerCountry', 'customer_country'],
    ['customerSoNo', 'customer_so_no'],
    ['customerDeliveryDate', 'customer_delivery_date'],
    ['expectedDeliveryAt', 'expected_delivery_at'],
    ['timeRange', 'time_range'],
    ['timeConfirmed', 'time_confirmed'],
    ['arrivalAt', 'arrival_at'],
    ['departureAt', 'departure_at'],
    ['shipoutDate', 'shipout_date'],
    ['customerDeliveredDate', 'customer_delivered_date'],
    ['etaArrivingPort', 'eta_arriving_port'],
    ['deliverySubstatus', 'delivery_substatus'],
    ['arrivesEmWarehouseDate', 'arrives_em_warehouse_date'],
    ['email', 'email'], ['customerType', 'customer_type'],
    ['salespersonId', 'salesperson_id'], ['buildingType', 'building_type'],
    ['driverId', 'driver_id'], ['driverName', 'driver_name'], ['vehicle', 'vehicle'],
    ['emergencyContactName', 'emergency_contact_name'],
    ['emergencyContactPhone', 'emergency_contact_phone'],
    ['emergencyContactRelationship', 'emergency_contact_relationship'],
  ];
  const PHONE_FIELDS = new Set(['phone', 'emergencyContactPhone']);
  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const [from, to] of map) {
    if (body[from] === undefined) continue;
    if (PHONE_FIELDS.has(from) && typeof body[from] === 'string') {
      const raw = body[from] as string;
      updates[to] = normalizePhone(raw) ?? raw;
    } else {
      updates[to] = body[from];
    }
  }
  coerceEmptyDates(updates);

  if (updates.delivery_substatus != null && updates.delivery_substatus !== '' &&
      !(HC_SUBSTATUS_VALUES as readonly string[]).includes(String(updates.delivery_substatus))) {
    return c.json({ error: 'invalid_substatus', reason: `delivery_substatus must be one of: ${HC_SUBSTATUS_VALUES.join(', ')} (or blank).` }, 400);
  }
  if (updates.delivery_substatus === '') updates.delivery_substatus = null;

  const soAmendMirror: Record<string, unknown> = {};
  if (body.amendDateFromCustomer !== undefined) {
    soAmendMirror.amend_date_from_customer = (body.amendDateFromCustomer === '' ? null : body.amendDateFromCustomer);
  }
  if (body.amendedDeliveryDate !== undefined) {
    soAmendMirror.amended_delivery_date = (body.amendedDeliveryDate === '' ? null : body.amendedDeliveryDate);
  }
  if (body.amendReason !== undefined) {
    soAmendMirror.amend_reason = (body.amendReason === '' ? null : body.amendReason);
  }

  if (Object.keys(updates).length === 1 && Object.keys(soAmendMirror).length === 0) {
    return c.json({ ok: true, changed: 0 });
  }

  /* The header PATCH had no company gate: `id` comes from the path and the SCM
     client is service-role, so a known id could edit another company's DO (and
     mirror the amend onto its SO). The predicate is HERE — the `activeCompanyId(c)`
     further down is the audit row's companyId fallback, NOT a guard. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: beforeRow } = await scopeToCompanyId(sb.from('delivery_orders')
    .select(DO_AUDIT_SELECT).eq('id', id), co.companyId).maybeSingle();
  if (!beforeRow) return c.json(NOT_THIS_COMPANY, 404);
  const before = (beforeRow ?? {}) as unknown as Record<string, unknown>;

  /* Header lock (owner ruling 2026-09-14, supersedes 2026-08-20): once a live SI/DR
     exists the customer / address / contact / commercial block freezes; only the
     dispatch-execution fields stay open. ONE rule, shared/do-header-lock.ts, which
     both screens read too. Downstream read paid only when a locked column changed. */
  const doLocked = doLockedHeaderChanges(updates, before);
  if (doLocked.length > 0 && (await doHasDownstream(sb, id))) {
    return c.json(identityLockedRefusal({
      error: 'do_identity_locked', fields: doLocked, labels: DO_IDENTITY_LABELS,
      what: 'Delivery Order', child: 'Sales Invoice or Delivery Return', ownFields: DO_HEADER_OPEN_DESCRIPTION,
    }), 409);
  }

  let writtenSo = false;
  let soMirrorError: string | null = null;
  let mirrorSoDocNo: string | null = null;

  if (Object.keys(updates).length > 1) {
    const { data, error } = await scopeToCompanyId(sb.from('delivery_orders').update(updates).eq('id', id), co.companyId).select('id, so_doc_no').maybeSingle();
    if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
    if (!data) return c.json(NOT_THIS_COMPANY, 404);
    mirrorSoDocNo = (data as { soDocNo?: string | null; so_doc_no?: string | null }).soDocNo
      ?? (data as { so_doc_no?: string | null }).so_doc_no ?? null;

    const auditPatch: Record<string, unknown> = {};
    for (const [camel, snake] of DO_AUDIT_FIELDS) {
      if (updates[snake] !== undefined) auditPatch[camel] = updates[snake];
    }
    await recordEntityAudit(sb, {
      entityType: 'DELIVERY_ORDER',
      entityId: id,
      entityDocNo: (before.do_number as string | null) ?? null,
      action: 'UPDATE',
      actor: c.get('houzsUser'),
      companyId: (before.company_id as number | null) ?? activeCompanyId(c),
      statusSnapshot: (before.status as string | null) ?? null,
      fieldChanges: diffFields(before, auditPatch, DO_AUDIT_FIELDS),
    });
  } else {
    const { data: doRow, error: doErr } = await sb.from('delivery_orders').select('id, so_doc_no').eq('id', id).maybeSingle();
    if (doErr) return c.json({ error: 'load_failed', reason: doErr.message }, 500);
    if (!doRow) return c.json({ error: 'not_found' }, 404);
    mirrorSoDocNo = (doRow as { soDocNo?: string | null; so_doc_no?: string | null }).soDocNo
      ?? (doRow as { so_doc_no?: string | null }).so_doc_no ?? null;
  }

  if (Object.keys(soAmendMirror).length > 0) {
    if (mirrorSoDocNo) {
      const patchUser = c.get('user');
      const emitMirrorAudit = await prepareSoAmendMirrorAudit(
        sb, mirrorSoDocNo, soAmendMirror,
        { id: patchUser.id, name: (patchUser.user_metadata as { name?: string } | undefined)?.name ?? null },
        `Delivery Order ${id}`,
      );
      const generation = await advanceSoGeneration(sb, mirrorSoDocNo, soAmendMirror);
      if (!generation.applied) {
        /* eslint-disable-next-line no-console */
        console.error('[so_amend_mirror] conflict', { doId: id, soDocNo: mirrorSoDocNo, reason: generation.reason });
        soMirrorError = `so_${generation.reason}`;
      } else {
        writtenSo = true;
        await emitMirrorAudit();
      }
    } else {
      soMirrorError = 'do_has_no_parent_so';
    }
  }

  await queueAcDoEdit(c, id);
  return c.json({
    ok: true,
    id,
    so_amend_mirrored: writtenSo || undefined,
    so_doc_no: mirrorSoDocNo || undefined,
    so_mirror_error: soMirrorError || undefined,
  });
});

export const addDeliveryOrderItemHandler = async (c: Context<{ Bindings: Env; Variables: Variables }, '/:id/items'>) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const user = c.get('user');
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }
  if (!it.itemCode) return c.json({ error: 'item_code_required' }, 400);

  {
    const codeCheck = await validateItemCodes(sb, [it.itemCode as string], activeCompanyId(c));
    if (!codeCheck.ok) return c.json(unknownItemCodeResponse(codeCheck.unknown), 409);
  }

  const childLock = await doHasDownstream(sb, id);
  if (childLock) return c.json(childLock, 409);

  /* company-scope: prove the PARENT DO, the gate the line PATCH and DELETE
     already carry. Without it company A holding B's DO uuid pushes a line onto
     B's delivery stamped with A's company, and on a shipped DO the resync moves
     B's stock out. The selected company_id feeds the audit row, not a predicate. */
  const { data: header, error: headerErr } = await scopeToCompany(
    sb.from('delivery_orders')
      .select('id, status, warehouse_id, do_number, company_id, so_doc_no').eq('id', id), c,
  ).maybeSingle();
  if (headerErr) return c.json({ error: 'lookup_failed', reason: headerErr.message }, 500);
  if (!header) return c.json({ error: 'not_found' }, 404);

  const h = header as { id: string; status: string | null; warehouse_id: string | null; so_doc_no: string | null };
  {
    const claimed = await claimedSoItemIdsOnDo(sb, id);
    if (!claimed.ok) return c.json({ error: claimed.error, message: claimed.message }, 500);
    const linked = await fillMissingSoItemIds(sb, h.so_doc_no, [it], claimed.ids);
    if (!linked.ok) return c.json({ error: linked.error, message: linked.message }, 400);
    it = (await resolveItemGroups(sb, [linked.items[0] as typeof it], activeCompanyId(c) ?? null))[0]!;
  }
  const addShipsNow = SHIPPED_STATES.includes((h.status ?? '').toUpperCase());
  const addWarehouseId = (await resolveDoLineWarehouses(
    sb,
    [{ id: 'add', so_item_id: (it.soItemId as string | null) ?? null }],
    h.warehouse_id ?? null,
    activeCompanyId(c),
  )).get('add') ?? null;
  let addShortages: StockShortage[] = [];
  const addIsService = isServiceLine({
    itemGroup: (it.itemGroup as string | null) ?? null,
    itemCode: (it.itemCode as string | null) ?? null,
  });
  const addIsCustomerGoods = (await customerGoodsCodes(sb, [String(it.itemCode ?? '')], activeCompanyId(c))).size > 0;
  if (addWarehouseId && !addIsService && !addIsCustomerGoods) {
    const stockLines = [{
      itemCode: String(it.itemCode ?? ''),
      productName: (it.description as string | null) ?? null,
      variantKey: computeVariantKey((it.itemGroup as string | null) ?? null, (it.variants as VariantAttrs | null) ?? null),
      qty: Number(it.qty ?? 0),
    }];
    addShortages = await checkStockAvailability(sb, addWarehouseId, stockLines, activeCompanyId(c));
  }

  const addPlan = await resolveShipCommitments(sb, [{
    lineRef: 'add',
    soItemId: (it.soItemId as string | null) ?? null,
    itemCode: String(it.itemCode ?? ''),
    itemGroup: (it.itemGroup as string | null) ?? null,
    variantKey: computeVariantKey((it.itemGroup as string | null) ?? null, (it.variants as VariantAttrs | null) ?? null),
    qty: Number(it.qty ?? 0),
  }], addWarehouseId ?? null, addShortages, activeCompanyId(c) ?? null,
  { doId: id, doNumber: (header as { do_number?: string | null }).do_number ?? null });
  if (addPlan.setConflicts.length > 0) {
    return c.json(sofaSetPoSplitResponse(addPlan.setConflicts), 409);
  }
  const addCommitments = addPlan.bindings;

  if (addShipsNow && addShortages.length > 0 && !(it as { confirmShortStock?: boolean }).confirmShortStock) {
    return c.json(shortStockResponse(addShortages, bindingList(addCommitments)), 409);
  }

  {
    const sid = it.soItemId as string | undefined;
    if (sid) {
      const remaining = await soRemainingByItemId(sb, [sid]);
      const rem = remaining.get(sid) ?? 0;
      const addQty = Number(it.qty ?? 0);
      if (addQty > rem) {
        return c.json({
          error: 'over_remaining',
          message: `Add qty ${addQty} exceeds remaining ${rem} on the linked Sales Order line.`,
          soItemId: sid, remaining: rem, requested: addQty,
        }, 409);
      }
    }
  }

  {
    const unlinked = await findUnlinkedSoLines(sb, h.so_doc_no, [{
      lineRef: 'add',
      itemCode: String(it.itemCode ?? ''),
      qty: Number(it.qty ?? 0),
      soItemId: (it.soItemId as string | null) ?? null,
    }]);
    const bad = unlinkedScanRefusal(unlinked, unlinkedSoLinesResponse);
    if (bad) return c.json(bad, 409);
  }

  let dropShipped = false;
  {
    const sofaOffenders = await findSofaLinesWithoutCompleteBatch(sb, [{
      itemCode: String(it.itemCode ?? ''),
      itemGroup: (it.itemGroup as string | null) ?? null,
      soItemId: (it.soItemId as string | null) ?? null,
    }], activeCompanyId(c));
    if (sofaOffenders.length > 0) {
      const dropship = await buildDropshipOffenders(sb, sofaOffenders);
      const allHavePo = dropship.length > 0 && dropship.every((o) => !!o.poNumber);
      if ((it as { dropShip?: boolean }).dropShip !== true || !allHavePo) {
        return c.json(sofaNoCompleteBatchResponse(sofaOffenders, dropship), 409);
      }
      dropShipped = true;
    }
    const { data: existingDoLines } = await sb
      .from('delivery_order_items').select('so_item_id').eq('delivery_order_id', id);
    const soIds = [
      ...((existingDoLines ?? []) as Array<{ so_item_id: string | null }>).map((r) => r.so_item_id),
      (it.soItemId as string | null) ?? null,
    ];
    const partial = await findIncompleteSofaSets(sb, soIds, activeCompanyId(c));
    if (partial.length > 0) return c.json(sofaIncompleteSetResponse(partial), 409);
  }

  const { data: maxNoRow } = await sb
    .from('delivery_order_items')
    .select('line_no')
    .eq('delivery_order_id', id)
    .order('line_no', { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();
  const nextLineNo = typeof (maxNoRow as { line_no?: number | null } | null)?.line_no === 'number'
    ? (maxNoRow as { line_no: number }).line_no + 1
    : null;
  const soIdc = await assertLinkedLineItemsMatch(sb, 'mfg_sales_order_items', [{ linkId: (it.soItemId as string | undefined) ?? null, itemCode: it.itemCode }], { source: 'Sales Order line' });
  if (!soIdc.ok) return c.json(soIdc.body, soIdc.status);
  const addPhotos = await loadCarriedSoLinePhotos(sb, [it as { soItemId?: unknown }], (q) => scopeToCompany(q, c));
  const row = buildItemRow(id, it, nextLineNo, addCommitments.get('add') ?? null, addPhotos);
  const { data, error } = await sb.from('delivery_order_items').insert({ ...row, company_id: activeCompanyId(c) }).select(ITEM).single();
  if (isSoLineOverDelivered(error)) return c.json({ error: 'over_remaining', message: 'Add qty exceeds remaining on the linked Sales Order line.', soItemId: it.soItemId ?? null, reason: error?.message }, 409);
  if (error) return dbWriteFailure(c, error, 'insert_failed', 'line');
  if (dropShipped) {
    const { error: dsErr } = await sb.from('delivery_orders').update({ is_dropship: true }).eq('id', id);
    if (dsErr && !(dsErr.message ?? '').includes('is_dropship')) {
      /* eslint-disable-next-line no-console */ console.error('[dropship] flag DO failed:', dsErr.message);
    }
  }
  await recomputeTotals(sb, id);
  await resyncInventoryForDo(sb, id, user?.id);

  {
    const line = data as unknown as Record<string, unknown>;
    const head = header as { do_number?: string | null; status?: string | null; company_id?: number | null };
    await recordEntityAudit(sb, {
      entityType: 'DELIVERY_ORDER',
      entityId: id,
      entityDocNo: head.do_number ?? null,
      action: 'UPDATE',
      actor: c.get('houzsUser'),
      companyId: head.company_id ?? activeCompanyId(c),
      statusSnapshot: head.status ?? null,
      note: `Line added: ${String(line.item_code ?? it.itemCode ?? '')}`,
      fieldChanges: compactChanges([
        fieldChange('itemCode', null, line.item_code ?? null),
        fieldChange('description', null, line.description ?? null),
        fieldChange('qty', null, line.qty ?? null),
        fieldChange('unitPriceSen', null, line.unit_price_sen ?? null),
        fieldChange('discountSen', null, line.discount_sen ?? null),
        fieldChange('lineTotalSen', null, line.line_total_sen ?? null),
      ]),
    });
  }

  await queueAcDoEdit(c, id, [], ((data as { id?: unknown } | null)?.id ? [String((data as { id?: unknown }).id)] : []));
  return c.json({ item: data }, 201);
};
deliveryOrdersMfg.post('/:id/items', addDeliveryOrderItemHandler);

deliveryOrdersMfg.patch('/:id/items/:itemId', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const itemId = c.req.param('itemId'); const user = c.get('user');
  /* company-scope: prove the PARENT DO first. The (itemId, delivery_order_id)
     pair every write below keys on is caller-supplied: it proves the two belong
     together, never whose they are. A line edit re-prices, re-binds its batch
     and re-syncs inventory. */
  {
    const { data: own, error: ownErr } = await scopeToCompany(
      sb.from('delivery_orders').select('id').eq('id', id), c,
    ).maybeSingle();
    if (ownErr) return c.json({ error: 'lookup_failed', reason: ownErr.message }, 500);
    if (!own) return c.json({ error: 'not_found' }, 404);
  }
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return c.json({ error: 'invalid_json' }, 400); }

  if (it.itemCode !== undefined) {
    const codeCheck = await validateItemCodes(sb, [it.itemCode as string], activeCompanyId(c));
    if (!codeCheck.ok) return c.json(unknownItemCodeResponse(codeCheck.unknown), 409);
  }

  /* A DO line edit moves stock and revenue, so it takes the strict company gate
     rather than the degrading one: an unresolved company refuses instead of
     reaching every company's lines. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const childLock = await doHasDownstream(sb, id);
  if (childLock) return c.json(childLock, 409);

  const { data: prev } = await scopeToCompanyId(sb.from('delivery_order_items')
    .select('qty, unit_price_sen, discount_sen, unit_cost_sen, item_code, item_group, description, uom, variants, notes, so_item_id, line_total_sen, rack_id, line_delivery_date, committed_po_batch_no, committed_variant_key, committed_batch_strict')
    .eq('id', itemId), co.companyId).maybeSingle();
  if (!prev) return c.json(NOT_THIS_COMPANY, 404);

  if (it.itemGroup !== undefined || it.itemCode !== undefined) {
    const [resolved] = await resolveItemGroups(sb, [{
      itemCode: (it.itemCode ?? prev.item_code) as string | null,
      itemGroup: (it.itemGroup ?? prev.item_group) as string | null,
    }], activeCompanyId(c) ?? null);
    it.itemGroup = resolved?.itemGroup ?? null;
  }

  const qty = it.qty !== undefined ? Number(it.qty) : Number(prev.qty);
  let patchCommitment: ShipBinding | null = null;

  /* Remaining-qty guard (Wei Siang 2026-05-30) — raising the qty of an
     SO-linked line may not push the SO line past its ordered qty. remaining is
     derived live and already counts THIS line's current qty, so the cap is
     remaining + prevQty. Decreases / ad-hoc lines (no so_item_id) skip. */
  if (it.qty !== undefined && qty > Number(prev.qty) && prev.so_item_id) {
    const remaining = await soRemainingByItemId(sb, [prev.so_item_id as string]);
    const cap = (remaining.get(prev.so_item_id as string) ?? 0) + Number(prev.qty);
    if (qty > cap) {
      return c.json({
        error: 'over_remaining',
        message: `New qty ${qty} exceeds the most this line can deliver (${cap}) for the linked Sales Order line.`,
        soItemId: prev.so_item_id, remaining: cap, requested: qty,
      }, 409);
    }
  }

  if (it.qty !== undefined && qty > Number(prev.qty) && prev.so_item_id) {
    const effGroup = (it.itemGroup ?? prev.item_group) as string | null;
    const effCode = String((it.itemCode as string | undefined) ?? (prev.item_code as string) ?? '');
    const isSofaLine = (effGroup ?? '').toUpperCase().includes('SOFA');
    if (isSofaLine) {
      const { data: soRow } = await sb.from('mfg_sales_order_items')
        .select('warehouse_id, allocated_batch_no').eq('id', prev.so_item_id).maybeSingle();
      const so = (soRow ?? null) as { warehouse_id: string | null; allocated_batch_no: string | null } | null;
      const batch = so?.allocated_batch_no ?? null;
      const variantKey = computeVariantKey(effGroup, (it.variants ?? prev.variants) as VariantAttrs | null);
      const delta = qty - Number(prev.qty);
      let have = 0;
      if (batch && so?.warehouse_id) {
        const sofaStock = await loadSofaBatchStock(sb, [effCode]);
        have = sofaStock.remaining.get(sofaStockKey(so.warehouse_id, batch, effCode, variantKey)) ?? 0;
      }
      if (!batch || !so?.warehouse_id || have < delta) {
        const offender = { itemCode: effCode, soItemId: prev.so_item_id as string };
        const dropship = await buildDropshipOffenders(sb, [offender]);
        const allHavePo = dropship.length > 0 && dropship.every((o) => !!o.poNumber);
        if ((it as { dropShip?: boolean }).dropShip !== true || !allHavePo) {
          return c.json(sofaNoCompleteBatchResponse([offender], dropship), 409);
        }
        const { error: dsErr } = await sb.from('delivery_orders').update({ is_dropship: true }).eq('id', id);
        if (dsErr && !(dsErr.message ?? '').includes('is_dropship')) {
          /* eslint-disable-next-line no-console */ console.error('[dropship] flag DO failed:', dsErr.message);
        }
      }
    }
  }

  if (it.qty !== undefined && qty > Number(prev.qty)) {
    const { data: doHeader } = await sb.from('delivery_orders').select('status, warehouse_id').eq('id', id).maybeSingle();
    const dh = (doHeader ?? { status: null, warehouse_id: null }) as { status: string | null; warehouse_id: string | null };
    if (SHIPPED_STATES.includes((dh.status ?? '').toUpperCase())) {
      const targetWh = (await resolveDoLineWarehouses(
        sb,
        [{ id: 'delta', so_item_id: (prev.so_item_id as string | null) ?? null }],
        dh.warehouse_id ?? null,
        activeCompanyId(c),
      )).get('delta') ?? null;
      if (targetWh) {
        const delta = qty - Number(prev.qty);
        const effGroup = (it.itemGroup ?? prev.item_group) as string | null;
        const effVariants = (it.variants ?? prev.variants) as VariantAttrs | null;
        const effCode = (it.itemCode as string | undefined) ?? (prev.item_code as string);
        const effVariantKey = computeVariantKey(effGroup, effVariants);
        const stockLines = [{
          itemCode: effCode,
          productName: (prev.description as string | null) ?? null,
          variantKey: effVariantKey,
          qty: delta,
        }];
        const shortages = isServiceLine({ itemGroup: effGroup, itemCode: effCode })
          || (await customerGoodsCodes(sb, [String(effCode ?? '')], activeCompanyId(c))).size > 0
          ? []
          : await checkStockAvailability(sb, targetWh, stockLines, activeCompanyId(c));
        const patchPlan = await resolveShipCommitments(sb, [{
          lineRef: 'patch',
          soItemId: (prev.so_item_id as string | null) ?? null,
          itemCode: effCode,
          itemGroup: effGroup,
          variantKey: effVariantKey,
          qty: delta,
          priorShippedQty: Number(prev.qty ?? 0),
          priorBatchNo: (prev.committed_po_batch_no as string | null) ?? null,
        }], targetWh, shortages, activeCompanyId(c) ?? null, { doId: id });
        if (patchPlan.setConflicts.length > 0) {
          return c.json(sofaSetPoSplitResponse(patchPlan.setConflicts), 409);
        }
        patchCommitment = patchPlan.bindings.get('patch') ?? null;
        if (shortages.length > 0 && !(it as { confirmShortStock?: boolean }).confirmShortStock) {
          return c.json(shortStockResponse(shortages, bindingList(patchPlan.bindings)), 409);
        }
      }
    }
  }

  // TASK #24 — guard against orphaning downstream papers. If the operator is
  // shrinking qty below what's already been invoiced + returned, those Invoice /
  // Delivery Return rows would point at qty that no longer exists on the DO.
  // Reject with a clear 409; the operator must cancel the SI / DR first.
  if (it.qty !== undefined && qty < Number(prev.qty)) {
    const consumed = await doLineConsumedQty(sb, itemId);
    if (qty < consumed) {
      return c.json({
        error: 'qty_below_downstream_consumption',
        message: `Cannot reduce qty to ${qty} — ${consumed} unit${consumed === 1 ? ' has' : 's have'} already been invoiced or returned for this line. Cancel the related Invoice / Delivery Return first.`,
        currentQty: Number(prev.qty), newQty: qty, consumed,
      }, 409);
    }
  }
  const unitPrice = it.unitPriceSen !== undefined ? Number(it.unitPriceSen) : Number(prev.unit_price_sen);
  const discount = it.discountSen !== undefined ? Number(it.discountSen) : Number(prev.discount_sen);
  /* A caller who cannot READ the cost must not WRITE it. GET /:id strips
     unit_cost_sen for a non-finance caller (#600), so a client that seeds its
     line draft off the detail payload and echoes it back would round-trip the
     stripped field as a genuine 0 and wipe the line's cost basis — the DR bug
     #632, on the DO. Latent today (the routed DeliveryOrderDetailV2 sends only
     rackId on this PATCH), but the endpoint accepts any caller's body and the
     un-repointed 2990 POS/admin app is a live consumer of these APIs. Keep the
     stored cost instead; a finance caller is unaffected. DO NOT relax this to a
     bare `!== undefined` — that test IS the trap. */
  const unitCost = (canViewScmFinance(c) && it.unitCostSen !== undefined)
    ? Number(it.unitCostSen)
    : Number(prev.unit_cost_sen);
  const lineTotal = Math.max(0, (qty * unitPrice) - discount);
  const lineCost = qty * unitCost;

  const updates: Record<string, unknown> = {
    qty, unit_price_sen: unitPrice, discount_sen: discount, unit_cost_sen: unitCost,
    line_total_sen: lineTotal, line_cost_sen: lineCost, line_margin_sen: lineTotal - lineCost,
  };
  for (const [from, to] of [
    ['itemCode', 'item_code'], ['itemGroup', 'item_group'], ['description', 'description'],
    ['uom', 'uom'], ['variants', 'variants'], ['notes', 'notes'],
    ['lineDeliveryDate', 'line_delivery_date'],
    ['rackId', 'rack_id'],
  ] as const) {
    if (it[from] !== undefined) updates[to] = it[from];
  }
  coerceEmptyDates(updates);
  if (patchCommitment) {
    updates['committed_po_batch_no'] = patchCommitment.poNumber;
    updates['committed_variant_key'] = patchCommitment.variantKey;
    updates['committed_batch_strict'] = patchCommitment.strictBatch;
  }
  if (it.lineDeliveryDate !== undefined) updates['line_delivery_date_overridden'] = true;
  if (it.lineDeliveryDateOverridden !== undefined) updates['line_delivery_date_overridden'] = Boolean(it.lineDeliveryDateOverridden);
  {
    const effGroup = (it.itemGroup ?? prev.item_group) as string | null | undefined;
    const effVariants = (it.variants ?? prev.variants) as Record<string, unknown> | null | undefined;
    updates['description2'] = buildVariantSummary(String(effGroup ?? ''), effVariants ?? null) || null;
  }

  const { error } = await scopeToCompanyId(sb.from('delivery_order_items').update(updates).eq('id', itemId), co.companyId);
  if (isSoLineOverDelivered(error)) return c.json({ error: 'over_remaining', message: 'New qty exceeds the most this line can deliver for the linked Sales Order line.', soItemId: prev.so_item_id ?? null, reason: error?.message }, 409);
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);

  /* Diff `updates` — the EFFECTIVE values written — against the stored row. qty
     / price / discount / cost are recomputed above from the body OR the prior
     row, so the body alone would not say what changed. The camel names are the
     ones AUDIT_FINANCE_FIELDS gates (unitCostSen et al), so a non-finance
     reader of the history is stripped exactly as they are on the detail. */
  {
    const meta = await loadDoAuditMeta(sb, id);
    const auditPatch: Record<string, unknown> = {};
    for (const [camel, snake] of DO_LINE_AUDIT_FIELDS) {
      if (updates[snake] !== undefined) auditPatch[camel] = updates[snake];
    }
    const lineChanges = diffFields(prev as unknown as Record<string, unknown>, auditPatch, DO_LINE_AUDIT_FIELDS);
    if (lineChanges.length > 0) {
      await recordEntityAudit(sb, {
        entityType: 'DELIVERY_ORDER',
        entityId: id,
        entityDocNo: meta.docNo,
        action: 'UPDATE',
        actor: c.get('houzsUser'),
        companyId: meta.companyId ?? activeCompanyId(c),
        statusSnapshot: meta.status,
        note: `Line edited: ${String((prev as { item_code?: string | null }).item_code ?? itemId)}`,
        fieldChanges: lineChanges,
      });
    }
  }

  await recomputeTotals(sb, id);
  await resyncInventoryForDo(sb, id, user?.id);
  try {
    const { data: doRow } = await sb.from('delivery_orders').select('so_doc_no').eq('id', id).maybeSingle();
    await syncSoDeliveredFromDo(sb, [(doRow as { so_doc_no?: string } | null)?.so_doc_no], user?.id);
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-sync] post-do-line-edit failed:', e); }
  await queueAcDoEdit(c, id);
  return c.json({ ok: true });
});

deliveryOrdersMfg.delete('/:id/items/:itemId', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const itemId = c.req.param('itemId'); const user = c.get('user');
  // company-scope: prove the parent DO — same reasoning as the line PATCH above.
  // Deleting a shipped line reverses inventory, so this is a stock write too.
  {
    const { data: own, error: ownErr } = await scopeToCompany(
      sb.from('delivery_orders').select('id').eq('id', id), c,
    ).maybeSingle();
    if (ownErr) return c.json({ error: 'lookup_failed', reason: ownErr.message }, 500);
    if (!own) return c.json({ error: 'not_found' }, 404);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  // Per-line downstream guard (PR #24) — block delete only if THIS line's qty
  // has been invoiced or returned. Tier 2's doc-level doHasDownstream is too
  // coarse here (would block deleting any line if any OTHER line had children);
  // PR #24's per-line check is the right granularity. The Tier-1 shipped-DO
  // 409 block is also superseded: PR #24 added inventory re-sync on shipped-DO
  // line delete, so deleting a non-consumed line on a shipped DO is now safe.
  const consumed = await doLineConsumedQty(sb, itemId);
  if (consumed > 0) {
    return c.json({
      error: 'line_has_downstream_consumption',
      message: `Cannot delete this line — ${consumed} unit${consumed === 1 ? ' has' : 's have'} already been invoiced or returned. Cancel the related Invoice / Delivery Return first to release the quantity.`,
      consumed,
    }, 409);
  }

  const { data: doomedRow } = await scopeToCompanyId(sb.from('delivery_order_items')
    .select('item_code, description, qty, unit_price_sen, discount_sen, line_total_sen')
    .eq('id', itemId), co.companyId).maybeSingle();
  if (!doomedRow) return c.json(NOT_THIS_COMPANY, 404);
  const doomed = (doomedRow ?? {}) as Record<string, unknown>;

  const retire = await retiredLineOf(sb, 'delivery_order_items', itemId);

  const { error } = await scopeToCompanyId(sb.from('delivery_order_items').delete().eq('id', itemId), co.companyId);
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);

  {
    const meta = await loadDoAuditMeta(sb, id);
    await recordEntityAudit(sb, {
      entityType: 'DELIVERY_ORDER',
      entityId: id,
      entityDocNo: meta.docNo,
      action: 'UPDATE',
      actor: c.get('houzsUser'),
      companyId: meta.companyId ?? activeCompanyId(c),
      statusSnapshot: meta.status,
      note: `Line removed: ${String(doomed.item_code ?? itemId)}`,
      fieldChanges: compactChanges([
        fieldChange('itemCode', doomed.item_code ?? null, null),
        fieldChange('description', doomed.description ?? null, null),
        fieldChange('qty', doomed.qty ?? null, null),
        fieldChange('unitPriceSen', doomed.unit_price_sen ?? null, null),
        fieldChange('discountSen', doomed.discount_sen ?? null, null),
        fieldChange('lineTotalSen', doomed.line_total_sen ?? null, null),
      ]),
    });
  }

  await recomputeTotals(sb, id);
  await resyncInventoryForDo(sb, id, user?.id);
  try {
    const { data: doRow } = await sb.from('delivery_orders').select('so_doc_no').eq('id', id).maybeSingle();
    await syncSoDeliveredFromDo(sb, [(doRow as { so_doc_no?: string } | null)?.so_doc_no], user?.id);
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-sync] post-do-line-delete failed:', e); }
  await queueAcDoEdit(c, id, retire);
  return c.json({ ok: true });
});

/* No payment ledger on the delivery order. The sales order is the one place a
   payment is taken (owner, 2026-09-12: 「SO 的付款要带去 DO 跟 SI」); the DO and
   the SI show the order's ledger. A DO-side GET/POST/DELETE used to live here
   over scm.delivery_order_payments, a table production never had — see
   docs/bugs/0888-the-delivery-order-payment-ledger-served-a-table-production.md. */

const CANCEL_RETRY_AFTER_MS = 60_000;
export const cancelReversalRetryDue = (updatedAt: string | null | undefined, nowMs: number): boolean =>
  Boolean(updatedAt) && nowMs - Date.parse(String(updatedAt)) >= CANCEL_RETRY_AFTER_MS;

export const patchDeliveryOrderStatusHandler = async (c: any) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const user = c.get('user');
  let body: {
    status?: string; signatureData?: string; podKey?: string; podKeys?: unknown;
    podLat?: number; podLng?: number; podAccuracyM?: number; podLocatedAt?: string;
    deliveredOn?: string;
    confirmShortStock?: boolean;
    receivedBy?: unknown;
  }; try { body = (await c.req.json()) as typeof body; } catch { return c.json({ error: 'invalid_json' }, 400); }
  if (!body.status) return c.json({ error: 'status_required' }, 400);
  const toStatus = String(body.status).trim().toUpperCase();
  if (!DO_STATUSES.has(toStatus)) {
    return c.json({
      error: 'invalid_status',
      reason: `"${body.status}" is not a valid Delivery Order status.`,
    }, 400);
  }

  /* CAPABILITY half of the gate for a writeBypass caller (storekeeper/driver,
     no scm.sales.delivery edit): does the position hold the verb — LOADED⇒
     do.load, DISPATCHED + POD chain⇒do.dispatch. Ownership for POD is the
     second half, once the DO crew is known (below). Real access skips both. */
  if (c.get('scmWriteBypassed')) {
    const capRefusal = statusCapabilityRefusal(c.get('houzsUser'), toStatus);
    if (capRefusal) return c.json(capRefusal, 403);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: cur } = await scopeToCompanyId(
    sb.from('delivery_orders').select('status, so_doc_no, customer_delivered_date, updated_at, on_hold').eq('id', id), co.companyId,
  ).maybeSingle();
  if (!cur) return c.json(NOT_THIS_COMPANY, 404);
  const prevStatus = (cur as { status: string }).status;

  /* OWNERSHIP half of the capability gate — POD by a bypassed driver may sign
     off ONLY their OWN, already-dispatched delivery (self scope must match the
     DO crew; an admin on behalf resolves to 'all'). prev MUST be stock-out, so
     a POD records arrival and never triggers a first ship. See do-status-
     capability.ts + deliveryScope.ts. Never reached by a real-access caller. */
  if (c.get('scmWriteBypassed') && POD_STATES.has(toStatus)) {
    if (!(DO_STOCK_OUT_STATES as readonly string[]).includes((prevStatus ?? '').toUpperCase()))
      return c.json({ error: 'illegal_status_transition', reason: 'A delivery can only be completed after it has been dispatched.' }, 409);
    const podScope = await resolveDeliveryScope(sb, c.get('houzsUser'));
    if (podScope.mode !== 'all' && !scopeMatchesAssignment(podScope, await fetchDoCrewAssignment(sb, id)))
      return c.json({ error: 'not_your_job', reason: 'You can only complete a delivery assigned to you.' }, 403);
  }

  if (toStatus === 'CANCELLED' && prevStatus === 'CANCELLED') {
    const retried = cancelReversalRetryDue((cur as { updated_at?: string | null }).updated_at, Date.now())
      ? await reverseInventoryForDo(sb, id, user.id).catch((e: unknown) => [`DO reversal threw: ${e instanceof Error ? e.message : 'unknown'}`])
      : [];
    return c.json({ deliveryOrder: { id, status: 'CANCELLED' }, movementErrors: retried.length ? retried : undefined });
  }
  /* Audit 2026-06-10 #1 (CRITICAL) — a CANCELLED DO is FINAL. Un-cancelling
     re-shipped goods with ZERO net stock deduction: the cancel's add-back
     ADJUSTMENT rows stand while deductInventoryForDo no-ops (original DO OUT
     rows still exist) → stock permanently inflated by the whole DO. Re-deliver
     via a NEW DO instead. */
  if (prevStatus === 'CANCELLED') {
    return c.json({
      error: 'do_cancelled_final',
      reason: 'A cancelled Delivery Order cannot be reactivated — its stock was already returned. Create a new DO to deliver again.',
    }, 409);
  }

  /* Audit gap #4 — legal-transition guard. Once a DO has shipped (an inventory
     OUT was written), it must NOT fall back to a pre-ship status: a plain status
     write does NOT reverse the OUT, so the DO reads un-shipped while its stock
     stays deducted. Cancel it (which DOES reverse) and raise a new DO instead.
     Forward + lateral moves, the confirm and CANCELLED are unaffected. STRICTER
     since 2026-08-22 — pre-ship is DRAFT alone, so LOADED→DRAFT is now refused,
     while DISPATCHED→LOADED is legal (both sides have their stock out). */
  {
    const prevUpper = (prevStatus ?? '').toUpperCase();
    if (DO_STOCK_OUT_STATUSES.has(prevUpper) && DO_PRESHIP_STATUSES.has(toStatus)) {
      return c.json({
        error: 'illegal_status_transition',
        reason: 'This Delivery Order has already shipped, so it cannot be moved back to a not-shipped status. Cancel it and create a new Delivery Order instead.',
      }, 409);
    }
  }

  if (toStatus === 'CANCELLED') {
    const childLock = await doHasDownstream(sb, id);
    if (childLock) return c.json(childLock, 409);
  }

  if (SHIPPED_STATES.includes(toStatus) && DO_PRESHIP_STATUSES.has((prevStatus ?? '').toUpperCase())) {
    if (isDocumentHeld(cur as { status: string; on_hold: boolean | null })) return c.json({ error: 'do_on_hold', message: 'This Delivery Order is on hold. Take it off hold first.' }, 409);
    const heldSo = await heldSoBehindLines(sb, 'delivery_order_items', 'delivery_order_id', id) ?? await firstHeldSo(sb, [(cur as { so_doc_no?: string | null }).so_doc_no]);
    if (heldSo) return c.json(soOnHoldResponse(heldSo), 409);
  }

  const now = new Date().toISOString();
  const ts: Record<string, string> = { updated_at: now };
  const tsNum: Record<string, number> = {};
  if (toStatus === 'DISPATCHED') ts.dispatched_at = now;
  const startsRun = toStatus === 'IN_TRANSIT' && (prevStatus ?? '').toUpperCase() !== 'IN_TRANSIT';
  if (startsRun) ts.departure_at = now;
  if (toStatus === 'SIGNED')     ts.signed_at = now;
  const delivered = toStatus === 'DELIVERED'
    ? deliveredPatch(body.deliveredOn, now, (cur as { customer_delivered_date?: string | null }).customer_delivered_date)
    : null;
  if (delivered === 'invalid') {
    return c.json({ error: 'invalid_delivered_on', reason: 'The delivery date must be a real date, not in the future.' }, 400);
  }
  if (delivered) Object.assign(ts, delivered);
  if (typeof body.signatureData === 'string' && body.signatureData) ts.signature_data = body.signatureData;
  if (typeof body.receivedBy === 'string' && body.receivedBy.trim()) ts.pod_received_by = body.receivedBy.trim().slice(0, 120);
  const podRaw = [body.podKey, ...(Array.isArray(body.podKeys) ? body.podKeys : [])].filter((k) => typeof k === 'string' && k);
  let podKeys: string[] = [];
  if (podRaw.length) {
    const claim = await claimPodPhotos(sb, c, user?.id ? String(user.id) : null, podRaw);
    if (!claim.ok) return c.json({ error: 'photo_not_accepted', reason: claim.reason }, 400);
    podKeys = claim.keys;
  }
  if (podKeys.length) ts.pod_r2_key = podKeys[0]!;
  const tsJson: Record<string, string[]> = podKeys.length ? { pod_photo_keys: podKeys } : {};

  const lat = typeof body.podLat === 'number' && Number.isFinite(body.podLat) ? body.podLat : null;
  const lng = typeof body.podLng === 'number' && Number.isFinite(body.podLng) ? body.podLng : null;
  if (lat !== null && lng !== null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    tsNum.pod_lat = lat;
    tsNum.pod_lng = lng;
    if (typeof body.podAccuracyM === 'number' && Number.isFinite(body.podAccuracyM) && body.podAccuracyM >= 0) {
      tsNum.pod_accuracy_m = body.podAccuracyM;
    }
    ts.pod_located_at = typeof body.podLocatedAt === 'string' && body.podLocatedAt ? body.podLocatedAt : now;
  }

  /* Over-delivery guard on FIRST ship (pre-ship -> shipped). A DRAFT DO skips
     the create-path cap (asDraft-gated) and can land its full qty, so the same
     cap is re-checked HERE — the single point a draft's stock leaves — before
     the flip, DRAFT→LOADED since 2026-08-22. 409 past the live remaining. */
  if (SHIPPED_STATES.includes(toStatus) && DO_PRESHIP_STATUSES.has((prevStatus ?? '').toUpperCase())) {
    const { data: shipLines } = await sb.from('delivery_order_items')
      .select('so_item_id, item_code, qty').eq('delivery_order_id', id);
    const rows = (shipLines ?? []) as Array<{ so_item_id: string | null; item_code: string | null; qty: number | null }>;
    const linkedQty = new Map<string, number>();
    const unlinkedByItemCode = new Map<string, number>();
    for (const l of rows) {
      if (l.so_item_id) {
        linkedQty.set(l.so_item_id, (linkedQty.get(l.so_item_id) ?? 0) + Number(l.qty ?? 0));
      } else if (l.item_code) {
        unlinkedByItemCode.set(l.item_code, (unlinkedByItemCode.get(l.item_code) ?? 0) + Number(l.qty ?? 0));
      }
    }
    const overDeliveryRefusal = {
      error: 'over_delivery',
      message: 'This delivery would ship more than the Sales Order ordered — another DO already covers it. Refresh and check the Sales Order.',
    };
    if (linkedQty.size > 0) {
      const remaining = await soRemainingByItemId(sb, [...linkedQty.keys()]);
      const over = findOverDeliveredSoItems(linkedQty, remaining);
      if (over.length > 0) {
        return c.json({ ...overDeliveryRefusal, conflicts: over }, 409);
      }
    }
    if (unlinkedByItemCode.size > 0) {
      const soDocNo = (cur as { so_doc_no?: string | null }).so_doc_no ?? null;
      if (soDocNo) {
        const remainingMap = await soDeliverableRemaining(sb, [soDocNo]);
        const openByItemCode = new Map<string, number>();
        for (const line of remainingMap.values()) {
          const key = itemCodeKey(line.itemCode);
          if (!key) continue;
          openByItemCode.set(key, (openByItemCode.get(key) ?? 0) + line.remaining);
        }
        const overCodes = findOverDeliveredUnlinkedItems(unlinkedByItemCode, openByItemCode);
        if (overCodes.length > 0) {
          return c.json({ ...overDeliveryRefusal, conflicts: overCodes }, 409);
        }
      }
    }
  }

  if (prevStatus === 'DRAFT' && SHIPPED_STATES.includes(toStatus)) {
    const { data: lines } = await sb.from('delivery_order_items').select('id, so_item_id, item_code, item_group, description, variants, qty').eq('delivery_order_id', id);
    const { data: head } = await sb.from('delivery_orders').select('warehouse_id').eq('id', id).maybeSingle();
    const shortages = await checkDoStockAvailability(sb, ((lines ?? []) as Array<{ id: string; so_item_id: string | null; item_code: string | null; item_group: string | null; description: string | null; variants: VariantAttrs | null; qty: number | null }>).map((l) => ({
      lineRef: l.id, soItemId: l.so_item_id, itemCode: l.item_code ?? '', itemGroup: l.item_group, productName: l.description,
      variantKey: computeVariantKey(l.item_group, l.variants), qty: Number(l.qty ?? 0),
    })), (head as { warehouse_id?: string | null } | null)?.warehouse_id ?? null, co.companyId);
    if (shortStockStops(shortages, body)) return c.json(shortStockResponse(shortages, []), 409);
  }

  /* Bug #3/#11 — ATOMIC cancel guard. Two concurrent cancels can both read a
     non-cancelled status and both reverse inventory (double-reverse). For CANCELLED
     the write is conditional on status != CANCELLED; "no row returned" = someone
     else already cancelled → idempotent echo, NO second reversal (Postgres serialises). */
  let data: { id: string; status: string } | null;
  if (toStatus === 'CANCELLED') {
    const { data: updated, error } = await scopeToCompanyId(sb.from('delivery_orders')
      .update({ status: toStatus, ...ts, ...tsNum, ...tsJson })
      .eq('id', id), co.companyId).neq('status', 'CANCELLED')
      .select('id, status').maybeSingle();
    if (isDeadlock(error)) return c.json(DEADLOCK_RETRY, 409);
    const dbLock = doCancelDbRefusal(error);
    if (dbLock) return c.json(dbLock, 409);
    if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
    if (!updated) {
      return c.json({ deliveryOrder: { id, status: 'CANCELLED' } });
    }
    data = updated as { id: string; status: string };
  } else {
    /* Written only over the status every guard above read: a cancel landing in between must not be overwritten, or a
       cancelled DO reads shipped with its stock already back on the shelf. */
    const { data: updated, error } = await scopeToCompanyId(sb.from('delivery_orders')
      .update({ status: toStatus, ...ts, ...tsNum, ...tsJson }).eq('id', id), co.companyId).eq('status', prevStatus).select('id, status').maybeSingle();
    if (isDeadlock(error)) return c.json(DEADLOCK_RETRY, 409);
    if (isSoLineOverDelivered(error)) return c.json({ error: 'over_delivery', message: 'This delivery would ship more than the Sales Order ordered: another DO already covers it. Refresh and check the Sales Order.', reason: error?.message }, 409);
    if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
    if (!updated) return c.json({ error: 'status_changed', reason: 'This delivery order just changed. Reload it and try again.' }, 409);
    data = updated as { id: string; status: string };
  }

  let movementErrors: string[] = [];
  let emailNotice: string | null = null;
  if (SHIPPED_STATES.includes(toStatus)) {
    movementErrors = await deductInventoryForDo(sb, id, user.id);
    if (DO_PRESHIP_STATUSES.has(prevStatus)) {
      const { data: doRow } = await sb.from('delivery_orders').select('so_doc_no').eq('id', id).maybeSingle();
      await syncSoDeliveredFromDo(sb, [(doRow as { so_doc_no?: string } | null)?.so_doc_no], user.id);
    }

    if ((CONFIRM_HOP_STATES as readonly string[]).includes(toStatus) && DO_PRESHIP_STATUSES.has((prevStatus ?? '').toUpperCase())) {
      emailNotice = await maybeSendDeliveryOrderEmail(sb, c.env, id);
    }
  }

  let twinProblem: string | null = null;
  if (SHIPPED_STATES.includes(toStatus) && DO_PRESHIP_STATUSES.has((prevStatus ?? '').toUpperCase())) {
    const { receiveConfirmedDelivery } = await import('./onsite-twin');
    twinProblem = await receiveConfirmedDelivery(c, sb, id, co.companyId);
  }

  if (toStatus === 'DELIVERED') {
    const { data: doRow } = await sb.from('delivery_orders').select('so_doc_no').eq('id', id).maybeSingle();
    await syncSoDeliveredFromDo(sb, [(doRow as { so_doc_no?: string } | null)?.so_doc_no], user.id);
  }

  /* Bug #1 — cancelling a DO AUTO-REVERSES the stock OUT via reverseInventoryForDo,
     NOT reverseMovements: the latter's balancing IN reuses the DO source key the
     partial UNIQUE uq_inv_mov_do_source rejects, so it silently no-ops. Idempotent. */
  if (toStatus === 'CANCELLED') {
    try {
      movementErrors.push(...(await reverseInventoryForDo(sb, id, user.id)));
    } catch (e) {
      movementErrors.push(`DO reversal threw: ${(e as Error)?.message ?? 'unknown'}`);
    }
    try {
      const { data: doRow } = await scopeToCompanyId(sb.from('delivery_orders').select('do_number, company_id').eq('id', id), co.companyId).maybeSingle();
      const doNo = (doRow as { do_number?: string } | null)?.do_number ?? null;
      if (doNo) await returnDoRacksOnCancel(sb, id, doNo, user.id, (doRow as { company_id?: number | null } | null)?.company_id ?? null);
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[do-rack] cancel reversal failed:', e); }
    try {
      const { data: doRow } = await sb.from('delivery_orders').select('so_doc_no').eq('id', id).maybeSingle();
      await syncSoDeliveredFromDo(sb, [(doRow as { so_doc_no?: string } | null)?.so_doc_no], user.id);
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-sync] post-do-cancel failed:', e); }
    try {
      const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
      await queueAllocationRecompute(sb, 'post-do-cancel');
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-do-cancel failed:', e); }
    const { data: doRow } = await sb.from('delivery_orders').select('do_number').eq('id', id).maybeSingle();
    await enqueueCancel(sb, {
      companyId: co.companyId,
      docType: 'DO',
      docNo: (doRow as { do_number?: string } | null)?.do_number ?? id,
      docId: id,
      self: { table: 'delivery_orders', keyCol: 'id', key: id },
      createdBy: c.get('houzsUser')?.id ?? null,
    });
  }

  if (startsRun) {
    try {
      const { data: stops, error: stopErr } = await sb.from('trip_stops').select('trip_id, created_at').eq('do_id', id)
        .order('created_at', { ascending: false });
      if (stopErr) throw new Error(stopErr.message);
      await startTripIfPlanned(sb, await preferredTripOfStops(sb, (stops ?? []) as Array<{ trip_id: string | null; created_at?: string | null }>));
    } catch (e) { console.error('[do-status] could not start the trip:', e); }
  }

  return c.json({
    deliveryOrder: data,
    movementErrors: movementErrors.length ? movementErrors : undefined,
    emailNotice: emailNotice ?? undefined,
    twinProblem: twinProblem ?? undefined,
  });
};
deliveryOrdersMfg.patch('/:id/status', patchDeliveryOrderStatusHandler);

export const patchDeliveryOrderArrivalHandler = async (c: any) => {
  const sb = c.get('supabase'); const id = c.req.param('id');
  if (c.get('scmWriteBypassed')) {
    const capRefusal = statusCapabilityRefusal(c.get('houzsUser'), 'IN_TRANSIT');
    if (capRefusal) return c.json(capRefusal, 403);
  }
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: cur, error: readErr } = await scopeToCompanyId(
    sb.from('delivery_orders').select('status, arrival_at').eq('id', id), co.companyId,
  ).maybeSingle();
  if (readErr) return c.json({ error: 'load_failed', reason: readErr.message }, 500);
  if (!cur) return c.json(NOT_THIS_COMPANY, 404);
  const row = cur as { status: string | null; arrival_at: string | null };
  const status = (row.status ?? '').toUpperCase();
  if (status !== 'DISPATCHED' && status !== 'IN_TRANSIT')
    return c.json({ error: 'illegal_status_transition', reason: 'Arrival can only be recorded for a delivery that is on the road.' }, 409);
  if (c.get('scmWriteBypassed')) {
    const scope = await resolveDeliveryScope(sb, c.get('houzsUser'));
    if (scope.mode !== 'all' && !scopeMatchesAssignment(scope, await fetchDoCrewAssignment(sb, id)))
      return c.json({ error: 'not_your_job', reason: 'You can only update a delivery assigned to you.' }, 403);
  }
  if (row.arrival_at) return c.json({ deliveryOrder: { id, arrival_at: row.arrival_at } });
  const now = new Date().toISOString();
  const { error } = await scopeToCompanyId(
    sb.from('delivery_orders').update({ arrival_at: now, updated_at: now }).eq('id', id).is('arrival_at', null),
    co.companyId,
  );
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  return c.json({ deliveryOrder: { id, arrival_at: now } });
};
deliveryOrdersMfg.patch('/:id/arrival', patchDeliveryOrderArrivalHandler);
deliveryOrdersMfg.get('/:id/pod-photo/:n', doPodPhotoHandler);
deliveryOrdersMfg.post('/:id/revert', revertDeliveryOrderHandler);

mountHoldRoute(deliveryOrdersMfg, 'do');
