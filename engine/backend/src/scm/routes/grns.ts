import { readStatusMoney } from '../lib/status-money';
import { lineDiscountShare } from '../shared/line-discount-share';
import { poPriceByPoItemId, poRefByPoItemId, stampGrnLinePoRefs, type LinePoRef } from '../lib/line-po-ref';
import { Hono } from 'hono';
import { GRN_STATUS_BUCKETS } from '../lib/grn-status-buckets';
import { GRN_HEADER_COLS, GRN_LIST_SELECT, grnListSelect, filterGrnList, orderGrnList, readGrnListFilters } from '../lib/grn-list-read'; import { attachGrnLines } from '../lib/grn-export-rows';
import { HELD_OR_TERM, isDocumentHeld } from '../lib/document-hold';
import { isReceivablePo } from '../lib/source-document-gates'; import { mountHoldRoute } from './document-hold-routes';
import { voChangeWaiting } from '../lib/renovation-po-change-guard';
import type { Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { createDraftGrnsFromPoItemsCore, IN_HOUSE_PO_REFUSAL, inHouseReceiptRefused, poIdsReceivedByProduction, type GrnFromPoItemsContext } from '../lib/grn-from-po-core';
import { getSupabaseService } from '../../db/supabase';
import { noteGrnScanAccepted } from '../lib/grn-scan-review';
import { writeMovements, defaultWarehouseId, reconcileDropshipBatches } from '../lib/inventory-movements';
import { dateOrNull, coerceEmptyDates } from '../lib/date-coerce';
import { grnHasDownstream } from '../lib/downstream-lock';
import { isPoLineOverReceived, qtyCapRefusal } from '../lib/qty-cap';
import { enqueueConvert, recordParentlessCreate, enqueueCancel, retiredLineOf, type AcRetiredLine } from '../lib/autocount-outbox';
import { sourcePoIdsForGrn } from '../lib/convert-parent';
import { queueAcGrnEdit } from '../lib/ac-grn-outbox';
import { buildGrnCancelReversals } from '../lib/grn-cancel-reversal';
import { grnReverseWouldGoNegative } from '../lib/grn-reverse-guard';
import { isMigratedNoStock } from '../lib/migrated-no-stock';
import { grnBooksStock, readGrnSiteFlag, SITE_FLAG_UNREADABLE } from '../lib/renovation-site-receipt';
import { loadGrnAuditMeta } from '../lib/grn-audit-meta';
import { runScmPgCommand } from '../lib/pg-supabase-transaction';
import { scheduleStockAllocationAfterCommand } from '../lib/stock-allocation-job';

import { reconcileUncostedOuts, reconcileUncostedAfterIn } from '../lib/oversell-retrocost';
import { catalogServiceCodes, markCatalogService } from '../lib/service-line-guard';
import { buildVariantSummary, computeVariantKey, effectiveDelivery, isServiceLine, type VariantAttrs } from '../shared';
import {
  orderSofaModuleRowsWithinBuilds,
  sortSoLinesByGroupRank,
} from '../shared/so-line-display';
import { recostFromGrn } from '../lib/recost';
import { normalizeExchangeRate, toMyrSen, normalizeCurrency, masterRateForCurrency } from '../lib/fx';
import { assertForeignRatePostable, assertForeignRatePatchable } from '../lib/fx-guard';
import { allocateLandedCharges, normalizeAllocationMethod } from '../lib/landed-allocation';
import { findUnlinkedPoLines, unlinkedPoLinesResponse } from '../lib/grn-unlinked-po-lines';
import { unlinkedEditRefusal, unlinkedScanRefusal } from '../lib/unlinked-line-edit-guard';
import { computeGrnFlags } from '../lib/grn-consumption-flags';
import {
  parsePoIdScope, loadOutstandingPoLines, toOutstandingPoItems,
} from '../lib/outstanding-po-lines';
import { checkReceiptCosts, refuseZeroCostReceipt, zeroCostAckColumns, ZERO_COST_RECEIPT_ERROR, type ReceiptCostLine } from '../lib/zero-cost-receipt-guard';
import { refuseWithoutWriting } from '../lib/no-write-refusal';
import { unknownProductCodeRefusal } from '../lib/validate-item-codes';
import { grnInheritedFieldChanges, grnInheritedLockedRefusal, grnHeaderInheritedChanges, grnHeaderInheritedRefusal, type GrnLinePrev, type GrnLinePatch } from '../lib/grn-inherited-lock';
import { scopeToCompany, activeCompanyId, stampCompany, companyDocPrefix,
  isCrossCompanySource, crossCompanyConversionBlocked, crossCompanySourceRefusal,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY } from '../lib/companyScope';
import { GOODS_RECEIVED_DOC, resolveDocId } from '../lib/doc-ref';

/* CROSS-COMPANY GUARD for the bare-create POST /, whose `purchaseOrderId` is an
   OPTIONAL body field on a path that also serves manual, PO-less receipts — so
   there is no single source read to scope. That path stamps the ACTIVE company
   on the new GRN and mints under the ACTIVE company's prefix, so receiving
   another company's PO would post the stock IN, and its cost, into the active
   company's inventory and books.

   Called inline via crossCompanySourceRefusal — the file-local wrapper this note
   used to sit on was one line of delegation and went 2026-08-18. Returns the
   refusal for the first offending PO, or null when every referenced PO is the
   active company's (unresolved degrades to allowed). The two declared converters
   (/from-pos, /from-po-items) no longer use it: they scope their source reads,
   so a cross-company PO is not visible to them at all. */
import { assertSourceLinesInCompany } from '../lib/ref-in-company';
import { parseLineNumbers, invalidLineNumberBody } from '../shared/line-numbers';
import { mintMonthlyDocNo, insertWithDocNoRetry } from '../lib/doc-no';
import { todayMyt } from '../lib/my-time';
import { paginateAll } from '../lib/paginate-all';
import { parseDocPageQuery, readDocPage } from '../lib/doc-batch-page';
import { makeDocBatchReader, poSearchMatches, receivablePoBase } from '../lib/purchase-picker-docs';
import { readStatusCounts } from '../lib/status-counts';
import { recordEntityAudit, assertAuditWritable, auditUnavailableBody, diffFields, compactChanges, fieldChange, statusChange } from '../lib/entity-audit';
import { GRN_LINE_AUDIT_FIELDS, GRN_LINE_AUDIT_SELECT } from '../lib/entity-audit-fields';
import { enrichLinesWithFabricSupplierCode } from '../lib/fabric-supplier-code';
import { eager } from '../lib/concurrency';
import { keyedVariantWithWarning, skuCategoryResolver, lineIdentityFields } from '../lib/sku-category';
import { pgrestIn } from '../lib/pgrest-in-list';

export const grns = new Hono<{ Bindings: Env; Variables: Variables }>();
grns.use('*', supabaseAuth);

const GRN_AUDIT_FIELDS: Array<[string, string]> = [
  ['supplierId', 'supplier_id'], ['receivedAt', 'received_at'],
  ['deliveryNoteRef', 'delivery_note_ref'], ['warehouseId', 'warehouse_id'],
  ['notes', 'notes'], ['currency', 'currency'],
  ['exchangeRate', 'exchange_rate'], ['allocationMethod', 'allocation_method'],
];

const GRN_AUDIT_SELECT =
  `id, grn_number, status, company_id, ${GRN_AUDIT_FIELDS.map(([, snake]) => snake).join(', ')}`;

export async function recordGrnCreate(
  sb: Variables['supabase'],
  actor: Variables['houzsUser'],
  fallbackCompanyId: number | null | undefined,
  grnId: string,
  lineCount: number,
  note?: string,
): Promise<void> {
  let row: Record<string, unknown> | null = null;
  try {
    const { data } = await sb.from('grns')
      .select('id, grn_number, status, company_id, supplier_id, warehouse_id, purchase_order_id, ' +
        'received_at, delivery_note_ref, currency, exchange_rate, allocation_method, total_sen')
      .eq('id', grnId).maybeSingle();
    row = (data ?? null) as Record<string, unknown> | null;
  } catch { /* best-effort — fall through with what we know */ }
  if (!row) return;
  await recordEntityAudit(sb, {
    entityType: 'GRN',
    entityId: grnId,
    entityDocNo: (row.grn_number as string | null) ?? null,
    action: 'CREATE',
    actor,
    companyId: (row.company_id as number | null) ?? fallbackCompanyId,
    statusSnapshot: (row.status as string | null) ?? null,
    note,
    fieldChanges: compactChanges([
      fieldChange('status', null, row.status ?? null),
      fieldChange('supplierId', null, row.supplier_id ?? null),
      fieldChange('purchaseOrderId', null, row.purchase_order_id ?? null),
      fieldChange('warehouseId', null, row.warehouse_id ?? null),
      fieldChange('receivedAt', null, row.received_at ?? null),
      fieldChange('deliveryNoteRef', null, row.delivery_note_ref ?? null),
      fieldChange('currency', null, row.currency ?? null),
      fieldChange('exchangeRate', null, row.exchange_rate ?? null),
      fieldChange('allocationMethod', null, row.allocation_method ?? null),
      fieldChange('totalSen', null, row.total_sen ?? null),
      fieldChange('lineCount', null, lineCount),
    ]),
  });
}

async function resolveReceiveWarehouse(
  sb: any,
  explicitWarehouseId: string | null,
  poItemIds: Array<string | null | undefined>,
): Promise<string | null> {
  if (explicitWarehouseId) return explicitWarehouseId;
  const ids = [...new Set(poItemIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return null;
  const { data: whRows } = await sb.from('purchase_order_items')
    .select('warehouse_id').in('id', ids);
  const whs = [...new Set(((whRows ?? []) as Array<{ warehouse_id: string | null }>)
    .map((r) => r.warehouse_id).filter((x): x is string => Boolean(x)))];
  return whs.length === 1 ? whs[0]! : null;
}

export async function resolvePoBatchByItem(
  sb: any,
  poItemIds: Array<string | null>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(poItemIds.filter((x): x is string => !!x))];
  if (ids.length === 0) return out;
  const { data: poi } = await sb.from('purchase_order_items')
    .select('id, purchase_order_id').in('id', ids);
  const rows = (poi ?? []) as Array<{ id: string; purchase_order_id: string | null }>;
  const poIds = [...new Set(rows.map((r) => r.purchase_order_id).filter((x): x is string => !!x))];
  if (poIds.length === 0) return out;
  const { data: pos } = await sb.from('purchase_orders')
    .select('id, po_number').in('id', poIds);
  const poNo = new Map<string, string>();
  for (const p of (pos ?? []) as Array<{ id: string; po_number: string }>) poNo.set(p.id, p.po_number);
  for (const r of rows) {
    const n = r.purchase_order_id ? poNo.get(r.purchase_order_id) : undefined;
    if (n) out.set(r.id, n);
  }
  return out;
}

/* ── Resolve a GRN's currency + exchange_rate on CREATE (migration 0082) ──────
   The GRN inherits its currency from the source PO (the receiver knows whether
   it's an RMB/USD receipt); an explicit body.currency wins; else MYR. The rate
   auto-fills from the currency MASTER (rate_to_myr) unless the body sends one.
   normalizeExchangeRate forces MYR → 1 and a foreign rate → finite > 0 (else 1),
   so an all-MYR GRN is exchange_rate 1 (a strict no-op). */
export async function resolveGrnFx(
  sb: any,
  poId: string | null | undefined,
  bodyCurrency: unknown,
  bodyRate: unknown,
): Promise<{ currency: string; exchange_rate: number }> {
  let currency = normalizeCurrency(bodyCurrency);
  if (poId && !bodyCurrency) {
    const { data: poRow } = await sb.from('purchase_orders')
      .select('currency').eq('id', poId).maybeSingle();
    const poCur = (poRow as { currency?: string | null } | null)?.currency;
    if (poCur) currency = normalizeCurrency(poCur);
  }
  const rateRaw = bodyRate !== undefined && bodyRate !== null
    ? bodyRate
    : await masterRateForCurrency(sb, currency);
  return { currency, exchange_rate: normalizeExchangeRate(rateRaw, currency) };
}

/* ── Landed-cost allocation (migration 0082) — "平摊" ────────────────────────
   Compute each goods line's share of the SERVICE-line (freight) charge pool and
   PERSIST it onto grn_items.allocated_charge_sen, so the FIFO lot cost and a
   later PI recost both fold it in deterministically. Returns the allocation
   result (with per-line landed unit cost) so the caller can stamp the IN
   movements. Pure-on-empty: chargePool === 0 ⇒ allocation 0 everywhere ⇒ no
   writes ⇒ byte-for-byte no-op for a GRN with no service lines. */
type AllocItemRow = {
  id: string; qty_accepted: number; item_code: string;
  unit_price_sen: number | null; line_total_sen?: number | null;
  item_group?: string | null;
};
async function computeAndStoreGrnAllocation(
  sb: any,
  items: AllocItemRow[],
  grnRate: unknown,
  method: ReturnType<typeof normalizeAllocationMethod>,
  companyId: number | null,
) {
  const m3ByCode = new Map<string, number>();
  const codes = [...new Set(items.map((it) => it.item_code).filter(Boolean))];
  if (codes.length > 0) {
    // Company-scoped: `code` is shared, and the other company's volume would
    // shift every goods line's share of the landed charge.
    const volQ = pgrestIn(sb.from('mfg_products').select('code, unit_m3_milli'), 'code', codes);
    const { data: prods } = await (companyId != null ? volQ.eq('company_id', companyId) : volQ);
    for (const p of (prods ?? []) as Array<{ code: string; unit_m3_milli: number | null }>) {
      m3ByCode.set(p.code, Number(p.unit_m3_milli ?? 0));
    }
  }
  const alloc = allocateLandedCharges(
    items.map((it) => ({
      id: it.id,
      itemGroup: it.item_group ?? null,
      itemCode: it.item_code,
      qty: Number(it.qty_accepted ?? 0),
      amountSen: Number(it.line_total_sen ?? 0),
      unitPriceSen: Number(it.unit_price_sen ?? 0),
      unitM3Milli: m3ByCode.get(it.item_code) ?? 0,
    })),
    method,
    grnRate,
  );
  // Persist allocated_charge_sen per goods line. ALWAYS write the computed
  // value (incl. resetting to 0) so a removed charge / re-split method change is
  // reflected — but only when there's something to reconcile (a non-zero pool
  // now, OR any line currently carries a non-zero allocation).
  const anyToReset = items.some((it) => Number((it as { allocated_charge_sen?: number | null }).allocated_charge_sen ?? 0) !== 0);
  if (alloc.chargePoolMyr > 0 || anyToReset) {
    await Promise.all(alloc.goods.map((g) =>
      sb.from('grn_items').update({ allocated_charge_sen: g.allocatedChargeSen }).eq('id', g.id),
    ));
  }
  return alloc;
}

async function reallocateGrnCharges(sb: any, grnId: string, companyId: number | null): Promise<void> {
  const { data: head } = await sb.from('grns')
    .select('exchange_rate, allocation_method').eq('id', grnId).maybeSingle();
  const grnRate = (head as { exchange_rate?: string | number | null } | null)?.exchange_rate ?? 1;
  const method = normalizeAllocationMethod((head as { allocation_method?: string | null } | null)?.allocation_method);
  const { data: items } = await sb.from('grn_items')
    .select('id, qty_accepted, item_code, unit_price_sen, line_total_sen, item_group, allocated_charge_sen')
    .eq('grn_id', grnId);
  await computeAndStoreGrnAllocation(sb, (items ?? []) as AllocItemRow[], grnRate, method, companyId);
}

/* ── Zero-cost receipt gate, adapted to this file's row shape ───────────────
   Resolves each line to the MYR cost the movement would actually carry, then
   asks the guard whether any of them would open a zero-cost stock layer.

   The cost fed in is the BASE landed figure — toMyrSen(unit_price_sen, rate)
   — not the freight-allocated one, because the allocation is computed and
   PERSISTED further down inside postGrnAndRollup and running it before a
   possible refusal would leave a write behind a rejected receipt. That only
   matters when a GRN carries a service (freight) line whose pool could lift a
   zero-priced goods line off zero, so a GRN with a non-zero charge pool is
   skipped rather than risk refusing a receipt that was in fact costed. */
export type ZeroCostRefusal = NonNullable<Awaited<ReturnType<typeof checkReceiptCosts>>>;
type GrnCostGateRow = {
  id: string; qty_accepted: number; item_code: string;
  unit_price_sen: number | null; line_total_sen?: number | null;
  item_group?: string | null; zero_cost_ack?: boolean | null;
};
async function checkGrnZeroCost(
  sb: any,
  items: GrnCostGateRow[],
  grnHeader: { company_id?: number | null; exchange_rate?: string | number | null } | null,
): Promise<ZeroCostRefusal | null> {
  if (items.length === 0) return null;
  const rate = grnHeader?.exchange_rate ?? 1;
  const chargePool = items
    .filter((it) => isServiceLine({ itemGroup: it.item_group ?? null, itemCode: it.item_code }))
    .reduce((sum, it) => sum + Math.abs(Number(it.line_total_sen ?? 0)), 0);
  if (chargePool > 0) return null;
  const lines: ReceiptCostLine[] = items.map((it) => ({
    id: it.id,
    itemCode: it.item_code,
    qtyAccepted: Number(it.qty_accepted ?? 0),
    unitCostSen: toMyrSen(Number(it.unit_price_sen ?? 0), rate),
    itemGroup: it.item_group ?? null,
    zeroCostAck: it.zero_cost_ack ?? false,
  }));
  return checkReceiptCosts(sb, lines, grnHeader?.company_id ?? null);
}

/* companyId is REQUIRED, not optional, and it is not defaulted. This function is
   the single chokepoint that writes inventory IN and rolls PO received_qty, so
   an omitted scope here would let one company's confirm commit stock against
   another's GRN. Callers get it from requireActiveCompanyId and refuse first. */
/* expectedStatus: what the caller saw when it decided to post. A confirm saw DRAFT, so a row that has since become POSTED
   is another confirm's, and reading the status afresh would let this call past the swap and book the stock again. */
export async function postGrnAndRollup(sb: any, grnId: string, userId: string, companyId: number, expectedStatus?: string): Promise<{ ok: true; movementErrors?: string[]; recountError?: string } | { ok: false; reason: string; status?: number; zeroCost?: ZeroCostRefusal }> {
  const { data: grnHeader, error: headErr } = await scopeToCompanyId(sb.from('grns')
    .select('grn_number, warehouse_id, company_id, exchange_rate, allocation_method, received_at')
    .eq('id', grnId), companyId).maybeSingle();
  const { data: items, error: itemsErr } = await sb.from('grn_items')
    .select('id, purchase_order_item_id, qty_accepted, item_code, material_name, unit_price_sen, line_total_sen, item_group, variants, zero_cost_ack')
    .eq('grn_id', grnId);
  /* A failed read is not "no lines": taken as empty it skipped the zero-cost gate and flipped the receipt to POSTED
     with no stock in, and a re-post then returned early on POSTED, so the goods were never received. Refuse before
     anything is written. */
  if (headErr || itemsErr) return { ok: false, reason: `grn read failed: ${(headErr ?? itemsErr)?.message ?? 'unknown'}`, status: 503 };

  /* ZERO-COST GATE — the last honest moment. Runs BEFORE the CAS flip so a
     refusal writes nothing at all: the GRN stays exactly as it was and the
     caller gets a 409. A zero unit price is legitimate on a Houzs PO (suppliers
     price the goods-received document, not the order), but a zero that reaches
     the FIFO trigger's IN branch becomes a zero-cost lot, then RM0 COGS, then a
     100% margin — and by then the unit has shipped and the COGS must never be
     rewritten. See zero-cost-receipt-guard.ts for why the discriminator is the
     SKU's own purchase history rather than a flag. */
  /* SITE RECEIPT (renovation, mig 0079): goods received at the customer's unit
     book no stock, so neither the zero-cost lot gate nor any movement applies.
     Read BEFORE the CAS flip so an unreadable flag refuses with nothing written. */
  const siteFlag = await readGrnSiteFlag(sb, grnId);
  if (siteFlag === 'unknown') return { ok: false, reason: SITE_FLAG_UNREADABLE.error, status: 503 };
  const booksStock = grnBooksStock(siteFlag);
  const zeroCost = booksStock ? await checkGrnZeroCost(sb, (items ?? []) as GrnCostGateRow[], grnHeader) : null;
  if (zeroCost) {
    return { ok: false, reason: ZERO_COST_RECEIPT_ERROR, status: 409, zeroCost };
  }

  // Flip to POSTED FIRST, THEN recount. recomputePoReceived excludes DRAFT lines
  // from a PO line's received_qty, so the confirm transition (which calls this
  // while the row is still DRAFT) MUST flip the row to POSTED before recounting —
  // otherwise this GRN's own just-confirmed lines wouldn't count. Idempotent on
  // the legacy already-POSTED path (no status change there).
  //
  /* GUARD 1 — the flip is an atomic compare-and-swap on the status this call
     actually observed, not `.neq('status','CLOSED')`. The old predicate matched
     ANY non-CLOSED row, so two concurrent confirms of one DRAFT GRN both flipped
     successfully and both went on to write the stock IN — doubling on-hand qty
     AND landed value, with no DB unique index behind it to reject the second
     write (unlike DO/DR, which have one). CAS-ing on the observed value means
     only the call that actually performs the transition proceeds; the loser
     matches no row and is refused. Same pattern stock-take already uses
     (stock-takes.ts, `.eq('status','OPEN')` on its POST flip).

     The expected value is READ rather than hard-coded to 'DRAFT' because the
     create-as-posted paths insert the row with status 'POSTED' and then call
     this chokepoint — hard-coding DRAFT would refuse every non-draft create. */
  const { data: preRow } = await scopeToCompanyId(
    sb.from('grns').select('status').eq('id', grnId), companyId,
  ).maybeSingle();
  const preStatus = (preRow as { status?: string | null } | null)?.status ?? null;
  if (preStatus == null) return { ok: false, reason: 'not_found', status: 404 };
  const preStatusNorm = preStatus.toUpperCase();
  /* A CANCELLED GRN already had its receipt reversed by an OUT; re-posting it
     would book the stock a second time against that reversal. CLOSED was already
     excluded by the old predicate. */
  if (preStatusNorm === 'CANCELLED' || preStatusNorm === 'CLOSED') {
    return { ok: false, reason: `grn_${preStatusNorm.toLowerCase()}`, status: 409 };
  }
  const { data, error } = await scopeToCompanyId(sb.from('grns').update({
    status: 'POSTED',
    posted_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }).eq('id', grnId), companyId).eq('status', expectedStatus ?? preStatus).select('id, status, posted_at').maybeSingle();
  if (isPoLineOverReceived(error)) return { ok: false, reason: 'qty_exceeds_remaining', status: 409 };
  if (error) return { ok: false, reason: error.message, status: 500 };
  if (!data) return { ok: false, reason: 'already_posting', status: 409 };

  const touchedPoItemIds = (items ?? [])
    .map((it: { purchase_order_item_id: string | null }) => it.purchase_order_item_id);
  const recount = await recomputePoReceived(sb, touchedPoItemIds);
  if (!recount.ok) {
    try {
      await recordEntityAudit(sb, {
        entityType: 'GRN',
        entityId: grnId,
        entityDocNo: (grnHeader as { grn_number?: string | null } | null)?.grn_number ?? null,
        action: 'RECOUNT_FAILED',
        companyId,
        source: 'postGrnAndRollup',
        note:
          `Receipt committed (GRN POSTED + stock IN) but the PO received_qty recount did not run: ` +
          `${recount.reason ?? 'unknown'}. The linked PO lines under-report until recounted.`,
      });
    } catch { /* the trail is the backstop, not another way to lose the receipt */ }
  }

  const movementErrors: string[] = [];
  const grnNo = (grnHeader as { grn_number: string } | null)?.grn_number ?? grnId;
  let warehouseId = (grnHeader as { warehouse_id: string | null } | null)?.warehouse_id
    ?? (await defaultWarehouseId(sb, companyId));
  const linkedPoItemIds = (items ?? [])
    .map((it: { purchase_order_item_id: string | null }) => it.purchase_order_item_id)
    .filter((x: string | null): x is string => !!x);
  if (linkedPoItemIds.length > 0) {
    const { data: poWhRows } = await sb.from('purchase_order_items')
      .select('warehouse_id').in('id', [...new Set(linkedPoItemIds)]);
    const poWhs = [...new Set(((poWhRows ?? []) as Array<{ warehouse_id: string | null }>)
      .map((r) => r.warehouse_id).filter((x): x is string => !!x))];
    if (poWhs.length === 1 && poWhs[0] !== warehouseId) {
      warehouseId = poWhs[0]!;
      await sb.from('grns').update({ warehouse_id: warehouseId, updated_at: new Date().toISOString() }).eq('id', grnId);
    }
  }
  /* Landed-cost core (migration 0082) — the GRN line unit_price_sen is in the
     GRN's OWN currency (RMB / USD / SGD / MYR, copied from the source PO). The
     FIFO lot must carry MYR, so convert the IN cost at the GRN's rate:
     unit_cost_sen = round(unit_price_sen × exchange_rate). For an MYR GRN the
     rate is 1 → toMyrSen is a byte-for-byte no-op (round(int×1) === int), so
     existing MYR lot costs / COGS / margins are unchanged. A later PI recost
     OVERWRITES this with the PI line price × the PI's own rate. */
  const grnRate = (grnHeader as { exchange_rate?: string | number | null } | null)?.exchange_rate ?? 1;
  /* Landed-cost allocation (migration 0082) — a SERVICE line (item_group='service'
     — freight, no supplier, just description + amount) is NOT goods: it creates
     NO inventory movement. Its amount is POOLED and allocated across the goods
     lines (QTY/VALUE/CBM, header allocation_method) so each goods line's FIFO lot
     cost = base MYR cost + its per-unit share of the freight, persisted as
     allocated_charge_sen. chargePool === 0 (no service lines) ⇒ allocation 0
     everywhere ⇒ byte-for-byte identical to the plain-goods path. */
  const method = normalizeAllocationMethod((grnHeader as { allocation_method?: string | null } | null)?.allocation_method);
  const itemRows = (items ?? []) as Array<{ id: string; purchase_order_item_id: string | null; qty_accepted: number; item_code: string; material_name: string | null; unit_price_sen: number | null; line_total_sen?: number | null; item_group?: string | null; variants?: VariantAttrs | null }>;
  const alloc = await computeAndStoreGrnAllocation(sb, itemRows, grnRate, method, companyId);
  const allocByItemId = new Map(alloc.goods.map((g) => [g.id, g]));
  if (warehouseId && items && booksStock) {
    const batchByItem = await resolvePoBatchByItem(
      sb,
      itemRows.map((it) => it.purchase_order_item_id),
    );
    const catalogService = await catalogServiceCodes(sb, companyId, itemRows.map((it) => it.item_code));
    const movements = itemRows
      // SERVICE lines (freight) never enter inventory — skip them here. Their
      // amount has already been allocated INTO the goods lines' lot cost above.
      .filter((it) => !isServiceLine({ itemGroup: it.item_group ?? null, itemCode: it.item_code }))
      .filter((it) => !catalogService.has(it.item_code))
      .filter((it) => it.qty_accepted > 0)
      .map((it) => ({
        movement_type: 'IN' as const,
        warehouse_id: warehouseId, item_code: it.item_code,
        variant_key: keyedVariantWithWarning(grnNo, it, computeVariantKey),
        product_name: it.material_name,
        qty: it.qty_accepted,
        unit_cost_sen: allocByItemId.get(it.id)?.landedUnitCostMyr
          ?? toMyrSen(Number(it.unit_price_sen ?? 0), grnRate),
        source_doc_type: 'GRN' as const,
        source_doc_id: grnId,
        source_doc_no: grnNo, movement_date: String((grnHeader as { received_at?: string | null } | null)?.received_at ?? '').slice(0, 10) || undefined,
        batch_no: it.purchase_order_item_id ? (batchByItem.get(it.purchase_order_item_id) ?? null) : null,
        performed_by: userId,
      }));
    /* GUARD 2 — has this GRN already booked its receipt? Direct mirror of
       deductInventoryForDo's idempotency guard #1 (delivery-orders-mfg.ts). The
       CAS above closes the concurrent-confirm race for callers that go through
       the status flip; this defends EVERY caller of the chokepoint, including a
       re-entry on an already-POSTED row (where the CAS legitimately matches and
       changes nothing). Post-time is the only moment a GRN has zero IN rows —
       the line-add / line-edit delta INs are written later, on an already-POSTED
       GRN, so they cannot make this guard fire early. */
    let alreadyBooked = false;
    if (movements.length > 0) {
      const { count: existingIn } = await sb.from('inventory_movements')
        .select('id', { head: true, count: 'exact' })
        .eq('source_doc_type', 'GRN')
        .eq('source_doc_id', grnId)
        .eq('movement_type', 'IN');
      alreadyBooked = (existingIn ?? 0) > 0;
    }
    if (movements.length > 0 && !alreadyBooked) {
      /* Capture the best-effort write result so the caller can surface a failed
         stock IN (was silently swallowed — GRN flipped POSTED with stock NOT
         booked and the caller never told). No rollback; just make it loud. */
      const res = await writeMovements(sb, movements, grnHeader?.company_id ?? null);
      if (!res.ok) movementErrors.push(`IN ${grnNo}: ${res.reason ?? 'unknown'}`);
      /* Receipt cutoff for the retro-cost reconciles below: the moment the IN rows
         posted. Only OUTs that shipped BEFORE this are eligible to draw on the
         arriving lots — a later order consumes them through the normal FIFO trigger
         at its own ship time (coverage-theft guard, migration 0154). */
      const receiptCutoffTs = new Date().toISOString();
      /* Drop-ship receipt reconcile (mig 0057) — the IN just created fresh
         batched lots. If a sofa was drop-shipped against this batch before
         receipt, its OUT consumed no lot; consume that outstanding shortfall
         from the new lots now so coverage + valuation don't double-count the
         already-shipped units. Ledger-driven + idempotent; best-effort (never
         rolls back the post). Only batched (sofa) lines have drop-ship semantics. */
      const reconcile = await reconcileDropshipBatches(
        sb,
        movements.map((m) => ({
          warehouse_id: m.warehouse_id,
          item_code: m.item_code,
          variant_key: m.variant_key,
          batch_no: m.batch_no ?? null,
        })),
        userId,
      );
      if (reconcile.affectedDoIds.length > 0) {
        try {
          const { restampDoActualCost } = await import('./delivery-orders-mfg');
          const { restampSiFromDo } = await import('../lib/recost');
          for (const doId of reconcile.affectedDoIds) {
            await restampDoActualCost(sb, doId);
            try { await restampSiFromDo(sb, doId); } catch { /* best-effort */ }
          }
        } catch (e) { /* eslint-disable-next-line no-console */ console.error('[dropship] DO restamp failed:', e); }
      }
      /* Oversell retro-cost (migration 0154) — NORMAL (non-drop-ship) DO short-
         ships. When a DO oversold via the soft "ship anyway" path, its short units
         shipped UNBATCHED and UNCOSTED (fn_consume_fifo discarded the qty_short) and
         inventory_balances went negative. The arriving lots let us retro-cost that
         outstanding shortfall now (plain FIFO, real lot cost) so COGS catches up and
         the signed-balance vs lot-value views re-converge. Scoped to prior shipments
         only (receiptCutoffTs) + non-drop-ship + non-cancelled + idempotent; drop-
         ship shorts are owned by the batched reconcile above (0088). Best-effort. */
      const oversell = await reconcileUncostedOuts(
        sb,
        movements.map((m) => ({
          warehouse_id: m.warehouse_id,
          item_code: m.item_code,
          variant_key: m.variant_key,
        })),
        receiptCutoffTs,
        userId,
      );
      if (oversell.affectedDoIds.length > 0) {
        try {
          const { restampDoActualCost } = await import('./delivery-orders-mfg');
          const { restampSiFromDo } = await import('../lib/recost');
          for (const doId of oversell.affectedDoIds) {
            await restampDoActualCost(sb, doId);
            try { await restampSiFromDo(sb, doId); } catch { /* best-effort */ }
          }
        } catch (e) { /* eslint-disable-next-line no-console */ console.error('[oversell] DO restamp failed:', e); }
      }
    }
  }
  if (booksStock) try {
    const { placeGrnLinesOnRacks } = await import('../lib/grn-rack-sync');
    await placeGrnLinesOnRacks(sb, grnId, grnNo, userId);
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[grn-rack] place failed:', e); }
  if (booksStock) try {
    const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
    await queueAllocationRecompute(sb, 'post-grn');
  } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-grn failed:', e); }
  return {
    ok: true,
    movementErrors: movementErrors.length ? movementErrors : undefined,
    recountError: recount.ok ? undefined : (recount.reason ?? 'unknown'),
  };
}

const HEADER = GRN_HEADER_COLS;
const ITEM =
  'id, grn_id, purchase_order_item_id, material_kind, item_code, material_name, supplier_sku, ' +
  'qty_received, qty_accepted, qty_rejected, rejection_reason, unit_price_sen, notes, ' +
  'item_group, description, description2, uom, discount_sen, variants, ' +
  'gap_inches, divan_height_inches, divan_price_sen, leg_height_inches, leg_price_sen, ' +
  'custom_specials, line_suffix, special_order_price_sen, ' +
  'line_total_sen, delivery_date, unit_cost_sen, ' +
  'invoiced_qty, returned_qty, created_at, ' +
  'allocated_charge_sen, ' +
  'rack_id, ' +
  'zero_cost_ack, zero_cost_reason, zero_cost_ack_by, zero_cost_ack_at';

const nextNumber = async (sb: ReturnType<Variables['supabase']['valueOf']> extends never ? never : any, prefix: string, table: string, col: string, c: any): Promise<string> => {
  const d = new Date();
  const yymm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const p = companyDocPrefix(c);
  return mintMonthlyDocNo(sb, table, col, `${p}${prefix}-${yymm}`);
};

export async function recomputeGrnTotals(sb: any, grnId: string) {
  const { data: items, error: itemsErr } = await sb.from('grn_items')
    .select('line_total_sen')
    .eq('grn_id', grnId);
  /* A failed READ is not an empty GRN, and `?? []` cannot tell them apart — it
     folded a transient blip into subtotal_sen / total_sen ZERO on a receipt
     whose lines were intact. The ERROR is the signal, never the emptiness: a
     genuinely empty GRN resolves error === null with data === [] and MUST still
     fall through to zero the header. */
  if (itemsErr) {
    /* eslint-disable-next-line no-console */
    console.error('[grn-recompute] item read failed — header left unchanged:', grnId, itemsErr.message);
    return;
  }
  const subtotal = (items ?? []).reduce((s: number, r: any) => s + (r.line_total_sen ?? 0), 0);
  const { error: updErr } = await sb.from('grns').update({
    subtotal_sen: subtotal,
    total_sen: subtotal,
    updated_at: new Date().toISOString(),
  }).eq('id', grnId);
  if (updErr) {
    /* eslint-disable-next-line no-console */
    console.error('[grn-recompute] header update failed — totals left STALE:', grnId, updErr.message);
  }
}

export async function verifyGrnOverReceipt(
  sb: any,
  grnId: string,
  poItemIds: Array<string | null | undefined>,
): Promise<{ poItemId: string; requested: number; remaining: number } | null> {
  const ids = [...new Set(poItemIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return null;
  try {
    const { data: poItems } = await sb.from('purchase_order_items')
      .select('id, qty').in('id', ids);
    const capById = new Map<string, number>(
      ((poItems ?? []) as Array<{ id: string; qty: number }>).map((r) => [r.id, r.qty ?? 0]),
    );
    const { data: sib } = await sb.from('grn_items')
      .select('purchase_order_item_id, qty_accepted, returned_qty, grn_id')
      .in('purchase_order_item_id', ids);
    const sibRows = (sib ?? []) as Array<{ purchase_order_item_id: string; qty_accepted: number; returned_qty: number; grn_id: string }>;
    const grnIds = [...new Set(sibRows.map((r) => r.grn_id).filter(Boolean))];
    const cancelled = new Set<string>();
    if (grnIds.length > 0) {
      const { data: gs } = await sb.from('grns').select('id, status').in('id', grnIds);
      for (const g of (gs ?? []) as Array<{ id: string; status: string }>) {
        if (g.id === grnId) continue;
        if (g.status === 'CANCELLED' || g.status === 'DRAFT') cancelled.add(g.id);
      }
    }
    const liveByPoi = new Map<string, number>();
    const thisGrnByPoi = new Map<string, number>();
    for (const r of sibRows) {
      if (cancelled.has(r.grn_id)) continue;
      const q = Math.max(0, Number(r.qty_accepted ?? 0) - Number(r.returned_qty ?? 0));
      liveByPoi.set(r.purchase_order_item_id, (liveByPoi.get(r.purchase_order_item_id) ?? 0) + q);
      if (r.grn_id === grnId) thisGrnByPoi.set(r.purchase_order_item_id, (thisGrnByPoi.get(r.purchase_order_item_id) ?? 0) + q);
    }
    for (const poiId of ids) {
      const cap = capById.get(poiId) ?? 0;
      const live = liveByPoi.get(poiId) ?? 0;
      if (live > cap) {
        const mine = thisGrnByPoi.get(poiId) ?? 0;
        return { poItemId: poiId, requested: mine, remaining: cap - (live - mine) };
      }
    }
    return null;
  } catch {
    /* ⚠️ AND THE THREE READS ABOVE DROP THEIR `error` — a PostgREST failure is
       RETURNED, not thrown, so it never reaches this catch. It folds to
       `?? []`, the cap check finds nothing over, and an over-received line
       stays committed. That is the 2026-08-13 swallowed-error class ("a guard
       that says all clear because it could not look", BUG-HISTORY.md), left
       here DELIBERATELY: reading those errors means 409-ing legitimate
       receipts on a transient blip, which reverses the best-effort policy this
       comment states, and that is the owner's call. The sweep fixed the guards
       whose fail-closed answer costs nothing; this one is listed, not churned.
       Same note applies to the add-line verifier below and to the over-invoice
       / over-return twins in purchase-invoices.ts, purchase-returns.ts and the
       purchase-consignment routes. */
    return null;
  }
}

export type RecountResult = { ok: boolean; reason?: string };

export async function recomputePoReceived(
  sb: any,
  poItemIds: Array<string | null | undefined>,
): Promise<RecountResult> {
  const ids = [...new Set(poItemIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return { ok: true };

  try {
    /* A FAILED READ STOPS THE RECOUNT before anything is written (READY audit
       F2, 2026-10-16). Unchecked, a failed grn_items read looked like "no
       receipts" and wrote received_qty 0 over real receipts, and a failed grns
       read counted CANCELLED / DRAFT lines as received — both reported ok, so
       no RECOUNT_FAILED row was left. The stored count stays as it was and the
       caller records the failure. */
    const { data: glines, error: glinesErr } = await sb.from('grn_items')
      .select('purchase_order_item_id, qty_accepted, returned_qty, grn_id')
      .in('purchase_order_item_id', ids);
    if (glinesErr) return { ok: false, reason: `GRN line read failed: ${glinesErr.message ?? 'unknown'}` };
    const rows = (glines ?? []) as Array<{ purchase_order_item_id: string; qty_accepted: number; returned_qty: number; grn_id: string }>;
    const grnIds = [...new Set(rows.map((r) => r.grn_id).filter(Boolean))];
    const cancelled = new Set<string>();
    if (grnIds.length > 0) {
      const { data: gs, error: gsErr } = await sb.from('grns').select('id, status').in('id', grnIds);
      if (gsErr) return { ok: false, reason: `GRN status read failed: ${gsErr.message ?? 'unknown'}` };
      for (const g of (gs ?? []) as Array<{ id: string; status: string }>) {
        // DRAFT GRNs have committed no receipt, so their lines must NOT count
        // toward a PO line's received_qty (same treatment as CANCELLED). The
        // confirm transition flips DRAFT → POSTED first, then runs the recount,
        // so a confirmed GRN's lines DO count.
        if (g.status === 'CANCELLED' || g.status === 'DRAFT') cancelled.add(g.id);
      }
    }
    const recvByPoi = new Map<string, number>(ids.map((id) => [id, 0]));
    for (const r of rows) {
      if (cancelled.has(r.grn_id)) continue;
      const net = Number(r.qty_accepted ?? 0) - Number(r.returned_qty ?? 0);
      recvByPoi.set(r.purchase_order_item_id, (recvByPoi.get(r.purchase_order_item_id) ?? 0) + Math.max(0, net));
    }
    /* CHECK THE WRITES. supabase-js RESOLVES on a rejected write rather than
       throwing, so a row refused by a constraint never reaches the catch below:
       discarding `{ data, error }` here made this function return { ok: true }
       and report `recountError: undefined` on a recount that did not happen. */
    const itemWrites = await Promise.all([...recvByPoi.entries()].map(([poiId, recv]) =>
      sb.from('purchase_order_items').update({ received_qty: recv }).eq('id', poiId),
    ));
    const itemErr = itemWrites.find((r: { error?: { message?: string } | null }) => r?.error);
    if (itemErr) {
      return { ok: false, reason: `received_qty write failed: ${itemErr.error?.message ?? 'unknown'}` };
    }

    const { data: poiRows, error: poiErr } = await sb.from('purchase_order_items')
      .select('purchase_order_id').in('id', ids);
    if (poiErr) return { ok: false, reason: `PO line read failed: ${poiErr.message ?? 'unknown'}` };
    const poIds = [...new Set(((poiRows ?? []) as Array<{ purchase_order_id: string }>)
      .map((r) => r.purchase_order_id).filter(Boolean))];
    for (const poId of poIds) {
      const { data: lines, error: linesErr } = await sb.from('purchase_order_items')
        .select('qty, received_qty').eq('purchase_order_id', poId);
      if (linesErr) return { ok: false, reason: `PO line read failed for ${poId}: ${linesErr.message ?? 'unknown'}` };
      const ll = (lines ?? []) as Array<{ qty: number; received_qty: number }>;
      if (ll.length === 0) continue;
      const anyReceived = ll.some((l) => (l.received_qty ?? 0) > 0);
      const fully = ll.every((l) => (l.received_qty ?? 0) >= l.qty);
      const newStatus = fully ? 'RECEIVED' : anyReceived ? 'PARTIALLY_RECEIVED' : 'SUBMITTED';
      const { data: head, error: headErr } = await sb.from('purchase_orders')
        .select('received_at').eq('id', poId).maybeSingle();
      if (headErr) return { ok: false, reason: `PO header read failed for ${poId}: ${headErr.message ?? 'unknown'}` };
      const prevReceivedAt = (head as { received_at: string | null } | null)?.received_at ?? null;
      const patch: Record<string, unknown> = { status: newStatus, updated_at: new Date().toISOString() };
      patch.received_at = fully ? (prevReceivedAt ?? new Date().toISOString()) : null;
      const { error: poErr } = await sb.from('purchase_orders')
        .update(patch).eq('id', poId).not('status', 'in', '("CANCELLED","ON_HOLD")');
      if (poErr) {
        return { ok: false, reason: `PO status write failed for ${poId}: ${poErr.message ?? 'unknown'}` };
      }
    }
    return { ok: true };
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.error(
      '[po-recount-failed] the GRN receipt is already committed but its PO roll-up did NOT run; ' +
        'these PO lines now UNDER-REPORT what was received until something recounts them',
      { poItemIds: ids, reason },
    );
    return { ok: false, reason };
  }
}

/* ── GRN child-lock guard (migration 0106) ─────────────────────────────────
   A GRN locks (read-only — no line edit / no cancel) once ANY of its lines has
   a downstream child: invoiced_qty > 0 OR returned_qty > 0 (a PI or PR line is
   drawn from it).

   The rule now lives in scm/lib/downstream-lock.ts with its three siblings
   (SO / PO / DO), which had drifted into four private copies in four route
   files. Same signature, same JSON, same behaviour — see that module for why
   it is also the ERP half of AutoCount's transferred-document rule. */

/* Downstream-consumption guard (bug #2): `grnReverseWouldGoNegative` moved to
   scm/lib/grn-reverse-guard.ts 2026-09-07, a MOVE not a rewrite. That module
   records the one thing a caller must know: it CANNOT see a migrated
   document, because the units really are on hand. */

grns.get('/', async (c) => {
  const sb = c.get('supabase');
  const pageRaw = c.req.query('page');
  const paginate = pageRaw !== undefined && pageRaw !== '';

  let data: unknown = null;
  let error: { message: string } | null = null;
  let total = 0;
  let page = 0;
  let pageSize = 50;
  let statusCounts: { all: number; draft: number; posted: number; cancelled: number } | undefined;
  let statusMoneySen: Record<string, number> | undefined;
  let countError: string | null = null;

  if (!paginate) {
    let q = sb.from('grns').select(GRN_LIST_SELECT).order('received_at', { ascending: false }).limit(500);
    const status = c.req.query('status'); if (status) q = q.eq('status', status);
    const supplierId = c.req.query('supplierId'); if (supplierId) q = q.eq('supplier_id', supplierId);
    q = scopeToCompany(q, c);
    const res = await q;
    data = res.data;
    error = res.error;
  } else {
    page = Math.max(0, Math.trunc(Number(pageRaw)) || 0);
    const psRaw = Number(c.req.query('pageSize'));
    pageSize = Number.isFinite(psRaw) && psRaw > 0 ? Math.min(100, Math.max(1, Math.trunc(psRaw))) : 50;

    const filters = readGrnListFilters((k) => c.req.query(k));
    const supplierId = filters.supplierId;
    let q = orderGrnList(filterGrnList(sb.from('grns').select(grnListSelect(filters), { count: 'exact' }), filters, c), filters.sort);
    q = q.range(page * pageSize, page * pageSize + pageSize - 1);

    const countBase = () => {
      let cq = sb.from('grns').select('*', { count: 'exact', head: true });
      cq = scopeToCompany(cq, c);
      if (supplierId) cq = cq.eq('supplier_id', supplierId);
      return cq;
    };
    const moneyProm = readStatusMoney((sel) => {
      let mq = scopeToCompany(sb.from('grns').select(sel), c);
      if (supplierId) mq = mq.eq('supplier_id', supplierId);
      return mq;
    }, 'total_sen', GRN_STATUS_BUCKETS);
    const countsProm = eager(Promise.all([
      countBase(),
      countBase().in('status', GRN_STATUS_BUCKETS.draft),
      countBase().in('status', GRN_STATUS_BUCKETS.posted),
      countBase().in('status', GRN_STATUS_BUCKETS.cancelled),
      countBase().or(HELD_OR_TERM),
    ]));
    const res = await q;
    data = res.data;
    error = res.error;
    total = res.count ?? (res.data?.length ?? 0);
    const [allC, draftC, postedC, cancelledC, onHoldC] = (await countsProm)();
    const counted = readStatusCounts({ all: allC, draft: draftC, posted: postedC, cancelled: cancelledC, on_hold: onHoldC });
    if (counted.ok) statusCounts = counted.counts; else countError = counted.reason;
    statusMoneySen = await moneyProm;
  }
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (countError) return c.json({ error: 'status_counts_failed', reason: countError }, 500);

  const rows = (data ?? []) as Array<{ id: string } & Record<string, unknown>>;
  const ids = rows.map((g) => g.id);
  const linesByGrn = new Map<string, Array<{ qty_accepted: number | null; invoiced_qty: number | null; returned_qty: number | null }>>();
  const grnByItem = new Map<string, string>();
  if (ids.length > 0) {
    const { data: lineRows, error: lineErr } = await paginateAll<{ id: string; grn_id: string; qty_accepted: number | null; invoiced_qty: number | null; returned_qty: number | null }>((from, to) => sb
      .from('grn_items')
      .select('id, grn_id, qty_accepted, invoiced_qty, returned_qty')
      .in('grn_id', ids)
      .order('id')
      .range(from, to));
    if (lineErr) return c.json({ error: 'load_failed', reason: lineErr.message }, 500);
    for (const li of (lineRows ?? []) as Array<{ id: string; grn_id: string; qty_accepted: number | null; invoiced_qty: number | null; returned_qty: number | null }>) {
      const arr = linesByGrn.get(li.grn_id) ?? [];
      arr.push({ qty_accepted: li.qty_accepted, invoiced_qty: li.invoiced_qty, returned_qty: li.returned_qty });
      linesByGrn.set(li.grn_id, arr);
      if (li.id) grnByItem.set(li.id, li.grn_id);
    }
  }
  const downstreamByGrn = new Map<string, Map<string, { docNumber: string; docType: 'PI' | 'PR'; qty: number }>>();
  if (grnByItem.size > 0) {
    const perItem = await grnLineDownstream(sb, [...grnByItem.keys()]);
    for (const [itemId, entries] of perItem.entries()) {
      const grnId = grnByItem.get(itemId);
      if (!grnId) continue;
      const acc = downstreamByGrn.get(grnId) ?? new Map();
      for (const e of entries) {
        const prev = acc.get(e.docNumber);
        if (prev) prev.qty += e.qty;
        else acc.set(e.docNumber, { docNumber: e.docNumber, docType: e.docType, qty: e.qty });
      }
      downstreamByGrn.set(grnId, acc);
    }
  }
  const grns = rows.map((g) => ({
    ...g,
    total_sen: (g.total_sen as number | null | undefined) ?? 0,
    downstream: [...(downstreamByGrn.get(g.id)?.values() ?? [])],
    ...computeGrnFlags(linesByGrn.get(g.id) ?? []),
  }));
  if (!paginate) return c.json({ grns });
  const withLines = await attachGrnLines(sb, c, grns); if (withLines.error !== null) return c.json({ error: 'lines_read_failed', reason: withLines.error }, 500);
  return c.json({ grns: withLines.rows, total, page, pageSize, statusCounts, statusMoneySen });
});

grns.get('/outstanding-po-items', async (c) => {
  const sb = c.get('supabase');
  const requestedPoIds = parsePoIdScope(c.req.query('poId'));

  const paged = requestedPoIds.length > 0 ? null : parseDocPageQuery(c.req.query());
  if (paged) {
    const scopeQuery = <Q,>(q: Q): Q => scopeToCompany(q, c);
    const matches = paged.q ? await poSearchMatches(sb, scopeQuery, paged.q) : null;
    if (matches?.error) return c.json({ error: 'load_failed', reason: matches.error }, 500);
    const supplierId = (c.req.query('supplierId') ?? '').trim() || null;
    const reader = makeDocBatchReader({ base: receivablePoBase(sb, scopeQuery, supplierId), numberCol: 'po_number', q: paged.q, matches });
    const page = await readDocPage({
      limit: paged.limit,
      cursor: paged.cursor,
      readBatch: reader.read,
      linesFor: async (docs) => {
        const ids = docs.map((d) => reader.idOf.get(d)).filter((x): x is string => !!x);
        const got = await loadOutstandingPoLines({ sb, scopeQuery, requestedPoIds: ids, isReceivable: isReceivablePo });
        if (got.error !== null) return { lines: [], error: got.error };
        const viaProduction = await poIdsReceivedByProduction(sb, got.rows);
        return { lines: await toOutstandingPoItems(sb, got.rows.filter((r) => !viaProduction.has(r.purchase_order_id)), effectiveDelivery), error: null };
      },
      docOf: (l) => l.poDocNo,
    });
    if (page.error !== null) return c.json({ error: 'load_failed', reason: page.error }, 500);
    return c.json({ items: page.lines, nextCursor: page.nextCursor, pageSize: paged.limit });
  }
  /* The read lives in lib/outstanding-po-lines.ts: paged rather than capped,
     scoped in SQL, and it reports WHY an empty answer is empty. Both predicates
     are handed IN — `scopeToCompany` because items carry company_id since mig
     0083 and it must fail closed when the company context cannot resolve (owner
     2026-08-10 "为什么 houzs 的数据进到去 2990": this picker used to return every
     company's lines), and `isReceivablePo` because it is the same predicate
     the create paths gate on, so the picker cannot offer what they refuse. */
  const loaded = await loadOutstandingPoLines({
    sb,
    scopeQuery: (q) => scopeToCompany(q, c),
    requestedPoIds,
    isReceivable: isReceivablePo,
  });
  if (loaded.error !== null) return c.json({ error: 'load_failed', reason: loaded.error }, 500);
  /* An in-house PO with a production order is received by completing that order: its lines are left out, and a PO the
     operator scoped to says so (scope.pos[].inHouse) instead of reading as fully received. */
  const viaProduction = await poIdsReceivedByProduction(sb, loaded.rows);
  const rows = loaded.rows.filter((r) => !viaProduction.has(r.purchase_order_id));
  const scope = viaProduction.size === 0 ? loaded.scope : {
    ...loaded.scope,
    pos: loaded.scope.pos.map((p) => (viaProduction.has(p.poId) ? { ...p, receivable: false, inHouse: true } : p)),
  };

  const outstanding = await toOutstandingPoItems(sb, rows, effectiveDelivery);

  return c.json({ items: outstanding, scope });
});

export type GrnLineDownstream = { docNumber: string; docType: 'PI' | 'PR'; qty: number; status: string };
export async function grnLineDownstream(
  sb: any,
  grnItemIds: string[],
): Promise<Map<string, GrnLineDownstream[]>> {
  const out = new Map<string, GrnLineDownstream[]>();
  const ids = [...new Set(grnItemIds.filter((x): x is string => Boolean(x)))];
  if (ids.length === 0) return out;

  const [piLinesRes, prLinesRes] = await Promise.all([
    sb.from('purchase_invoice_items').select('grn_item_id, qty, purchase_invoice_id').in('grn_item_id', ids),
    sb.from('purchase_return_items').select('grn_item_id, qty_returned, purchase_return_id').in('grn_item_id', ids),
  ]);
  const piLines = (piLinesRes.data ?? []) as Array<{ grn_item_id: string | null; qty: number; purchase_invoice_id: string }>;
  const prLines = (prLinesRes.data ?? []) as Array<{ grn_item_id: string | null; qty_returned: number; purchase_return_id: string }>;

  const piIds = [...new Set(piLines.map((r) => r.purchase_invoice_id).filter(Boolean))];
  const prIds = [...new Set(prLines.map((r) => r.purchase_return_id).filter(Boolean))];
  const [piHeadRes, prHeadRes] = await Promise.all([
    piIds.length > 0 ? sb.from('purchase_invoices').select('id, invoice_number, status').in('id', piIds) : Promise.resolve({ data: [] }),
    prIds.length > 0 ? sb.from('purchase_returns').select('id, return_number, status').in('id', prIds) : Promise.resolve({ data: [] }),
  ]);
  const piMeta = new Map<string, { docNumber: string; status: string }>();
  for (const p of (piHeadRes.data ?? []) as Array<{ id: string; invoice_number: string | null; status: string | null }>) {
    if ((p.status ?? '').toUpperCase() === 'CANCELLED') continue;
    piMeta.set(p.id, { docNumber: p.invoice_number ?? '—', status: (p.status ?? '').toUpperCase() });
  }
  const prMeta = new Map<string, { docNumber: string; status: string }>();
  for (const p of (prHeadRes.data ?? []) as Array<{ id: string; return_number: string | null; status: string | null }>) {
    if ((p.status ?? '').toUpperCase() === 'CANCELLED') continue;
    prMeta.set(p.id, { docNumber: p.return_number ?? '—', status: (p.status ?? '').toUpperCase() });
  }

  const push = (grnItemId: string | null, entry: GrnLineDownstream) => {
    if (!grnItemId) return;
    const arr = out.get(grnItemId) ?? [];
    arr.push(entry);
    out.set(grnItemId, arr);
  };
  for (const r of piLines) {
    const meta = piMeta.get(r.purchase_invoice_id);
    if (!meta) continue;
    push(r.grn_item_id, { docNumber: meta.docNumber, docType: 'PI', qty: Number(r.qty ?? 0), status: meta.status });
  }
  for (const r of prLines) {
    const meta = prMeta.get(r.purchase_return_id);
    if (!meta) continue;
    push(r.grn_item_id, { docNumber: meta.docNumber, docType: 'PR', qty: Number(r.qty_returned ?? 0), status: meta.status });
  }
  return out;
}

grns.get('/:id', async (c) => {
  const sb = c.get('supabase');
  const resolved = await resolveDocId(GOODS_RECEIVED_DOC, c.req.param('id'), (q) => scopeToCompany(q, c), sb);
  if (!resolved.ok) return c.json(resolved.body, resolved.status);
  const id = resolved.id;
  const [h, i] = await Promise.all([
    scopeToCompany(sb.from('grns').select(`${HEADER}, supplier:suppliers(id, code, name, contact_person, phone, email, address), purchase_order:purchase_orders(id, po_number)`), c).eq('id', id).maybeSingle(),
    sb.from('grn_items').select(ITEM).eq('grn_id', id).order('created_at'),
  ]);
  if (h.error) return c.json({ error: 'load_failed', reason: h.error.message }, 500);
  if (!h.data) return c.json({ error: 'not_found' }, 404);
  const headerWarehouseId = (h.data as unknown as { warehouse_id?: string | null }).warehouse_id;
  if (headerWarehouseId) {
    const { data: wh } = await sb.from('warehouses').select('code').eq('id', headerWarehouseId).maybeSingle();
    (h.data as unknown as Record<string, unknown>).warehouse_code = (wh as { code?: string } | null)?.code ?? null;
  }
  const itemRows = (i.data ?? []) as Array<{ qty_accepted?: number | null; invoiced_qty?: number | null; returned_qty?: number | null }>;
  const grn = { ...(h.data as Record<string, unknown>), ...computeGrnFlags(itemRows) };

  type GrnLineRow = Record<string, unknown> & { id: string; purchase_order_item_id: string | null; item_code: string };
  const lineItems = orderSofaModuleRowsWithinBuilds(
    sortSoLinesByGroupRank(
      ((i.data ?? []) as unknown as Array<Record<string, unknown> & { id: string; purchase_order_item_id: string | null; item_code: string }>)
        .map((it): GrnLineRow => ({ ...it, item_code: it.item_code })),
      (r) => r.item_group as string | null | undefined,
    ),
  );
  const headerReceivedAt = (h.data as { received_at?: string | null }).received_at ?? null;
  const poItemIds = [...new Set(lineItems.map((it) => it.purchase_order_item_id).filter((x): x is string => Boolean(x)))];
  let poRefs: ReadonlyMap<string, LinePoRef> = new Map(); let poPrices: ReadonlyMap<string, number | null> = new Map();
  const poQtyByItemId = new Map<string, number>();
  const downstreamMap = await grnLineDownstream(sb, lineItems.map((it) => it.id));
  if (poItemIds.length > 0) {
    const { data: poiRows } = await sb.from('purchase_order_items')
      .select('id, qty, unit_price_sen, purchase_order_id, po:purchase_orders ( po_number )')
      .in('id', poItemIds);
    const rows = (poiRows ?? []) as Array<{ id: string; qty: number | null; purchase_order_id: string | null; po: { po_number: string } | Array<{ po_number: string }> | null }>;
    poRefs = poRefByPoItemId(rows); poPrices = poPriceByPoItemId(rows as Array<{ id: string; unit_price_sen?: number | null }>);
    for (const r of rows) if (r.qty != null) poQtyByItemId.set(r.id, Number(r.qty));
  }
  stampGrnLinePoRefs(lineItems, poRefs, poPrices);
  const items = lineItems.map((it) => ({
    ...it,
    ordered_qty: it.purchase_order_item_id ? (poQtyByItemId.get(it.purchase_order_item_id) ?? null) : null,
    received_at: headerReceivedAt,
    downstream: downstreamMap.get(it.id) ?? [],
  }));
  await enrichLinesWithFabricSupplierCode(sb, c, items);
  return c.json({ grn, items });
});

grns.get('/:id/linked', async (c) => {
  const sb = c.get('supabase'); const id = c.req.param('id');

  const [grnRes, piRes, prRes] = await Promise.all([
    scopeToCompany(sb.from('grns')
      .select('id, purchase_order_id, purchase_order:purchase_orders(id, po_number)')
      .eq('id', id), c)
      .maybeSingle(),
    sb.from('purchase_invoices')
      .select('id, invoice_number, status, invoice_date')
      .eq('grn_id', id)
      .order('invoice_date', { ascending: false }),
    sb.from('purchase_returns')
      .select('id, return_number, status, return_date')
      .eq('grn_id', id)
      .order('return_date', { ascending: false }),
  ]);

  if (grnRes.error) return c.json({ error: 'load_failed', reason: grnRes.error.message }, 500);
  if (!grnRes.data) return c.json({ error: 'not_found' }, 404);
  if (piRes.error)  return c.json({ error: 'load_failed', reason: piRes.error.message  }, 500);
  if (prRes.error)  return c.json({ error: 'load_failed', reason: prRes.error.message  }, 500);

  const raw = grnRes.data as unknown as {
    purchase_order?: { id: string; po_number: string } | Array<{ id: string; po_number: string }> | null;
  };
  const poJoin = raw.purchase_order;
  const po: { id: string; po_number: string } | null =
    Array.isArray(poJoin) ? (poJoin[0] ?? null) : (poJoin ?? null);

  let invoices = (piRes.data ?? []) as Array<{ id: string; invoice_number: string; status: string; invoice_date: string }>;
  try {
    const { data: myLines } = await sb.from('grn_items').select('id').eq('grn_id', id);
    const grnItemIds = ((myLines ?? []) as Array<{ id: string }>).map((r) => r.id);
    if (grnItemIds.length) {
      const { data: piLines } = await sb.from('purchase_invoice_items')
        .select('purchase_invoice_id').in('grn_item_id', grnItemIds);
      const piIds = [...new Set(((piLines ?? []) as Array<{ purchase_invoice_id: string | null }>)
        .map((r) => r.purchase_invoice_id).filter((x): x is string => Boolean(x)))];
      const missing = piIds.filter((pid) => !invoices.some((v) => v.id === pid));
      if (missing.length) {
        const { data: extra } = await sb.from('purchase_invoices')
          .select('id, invoice_number, status, invoice_date').in('id', missing);
        invoices = [...invoices, ...((extra ?? []) as typeof invoices)]
          .sort((a, b) => String(b.invoice_date).localeCompare(String(a.invoice_date)));
      }
    }
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[grn linked] line-level PI union failed', { id, error: e });
  }

  return c.json({
    purchaseOrder: po,
    invoices,
    returns:       prRes.data ?? [],
  });
});

async function sourcePoIds(sb: Variables['supabase'], body: Record<string, unknown>): Promise<string[]> {
  const lineIds = (Array.isArray(body.items) ? body.items as Array<{ purchaseOrderItemId?: string | null }> : []).map((i) => i.purchaseOrderItemId).filter((x): x is string => !!x);
  const { data } = lineIds.length ? await sb.from('purchase_order_items').select('purchase_order_id').in('id', lineIds) : { data: [] };
  return [...new Set([body.purchaseOrderId as string | null | undefined, ...((data ?? []) as Array<{ purchase_order_id: string }>).map((r) => r.purchase_order_id)].filter((x): x is string => !!x))];
}

grns.post('/', async (c) => {
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return refuseWithoutWriting(c, { error: 'invalid_json' }, 400); }
  const asDraft = (body as { asDraft?: unknown }).asDraft === true;
  if (await inHouseReceiptRefused(c.get('supabase'), c, body.supplierId, await sourcePoIds(c.get('supabase'), body))) return refuseWithoutWriting(c, IN_HOUSE_PO_REFUSAL, 409);
  if (body.status === 'DRAFT') return refuseWithoutWriting(c, { error: 'draft_status_not_supported', message: 'Use asDraft:true to save a GRN as a draft.' }, 400);
  if (!body.supplierId) return refuseWithoutWriting(c, { error: 'supplier_required' }, 400);
  const items = body.items as Array<Record<string, unknown>> | undefined;
  if (!Array.isArray(items) || !items.length) return refuseWithoutWriting(c, { error: 'items_required' }, 400);

  const sb = c.get('supabase'); const user = c.get('user');
  const unknownCodes = await unknownProductCodeRefusal(sb, items.map((it) => ({ code: it.itemCode, kind: it.materialKind })), activeCompanyId(c));
  if (unknownCodes) return refuseWithoutWriting(c, unknownCodes, 409);
  const grnGroupOf = await skuCategoryResolver(sb, items.map((it) => ({ materialKind: 'mfg_product', itemCode: it.itemCode })), activeCompanyId(c) ?? null);

  /* Over-receipt guard — PO-linked lines can't accept more than the PO line's
     remaining (qty - received_qty). Mirrors the same 409 the From-PO flows
     enforce, so the manual New-GRN form can't sneak past the gate. Lines with
     no purchase_order_item_id (free / manual receipts) are uncapped. Picks that
     target the SAME PO line within one GRN are summed. */
  {
    const acceptedByPoItem = new Map<string, number>();
    for (const it of items) {
      const poItemId = (it.purchaseOrderItemId as string | undefined) ?? null;
      if (!poItemId) continue;
      const accepted = Number(it.qtyAccepted ?? it.qtyReceived ?? 0);
      acceptedByPoItem.set(poItemId, (acceptedByPoItem.get(poItemId) ?? 0) + accepted);
    }
    if (acceptedByPoItem.size > 0) {
      const xl = await assertSourceLinesInCompany(sb, c, 'purchase_order_items', [...acceptedByPoItem.keys()], { lines: items, linkField: 'purchaseOrderItemId', source: 'Purchase Order line' });
      if (!xl.ok) return refuseWithoutWriting(c, xl.body, xl.status);
      const { data: poItems } = await sb.from('purchase_order_items')
        .select('id, qty, received_qty, po:purchase_orders!inner ( status, on_hold )').in('id', [...acceptedByPoItem.keys()]);
      /* Receivable-PO guard (audit gap #5) — a PO-linked line may only be
         received while its source PO is receivable. Only `/from-po-items`
         enforced this; the manual New-GRN form (this path) could slip PO-linked
         lines onto a DRAFT / CANCELLED / already-RECEIVED PO and write stock IN.
         Manual (no-PO) lines never reach here — they carry no
         purchase_order_item_id, so the intentional manual-GRN flow is unaffected. */
      type EPo = { status: string; on_hold: boolean | null };
      for (const r of (poItems ?? []) as Array<{ id: string; po: EPo | EPo[] | null }>) {
        const po = Array.isArray(r.po) ? (r.po[0] ?? null) : r.po;
        if (!isReceivablePo(po)) {
          return refuseWithoutWriting(c, { error: 'po_not_receivable', poItemId: r.id, status: po?.status ?? null, onHold: isDocumentHeld(po) }, 409);
        }
      }
      const changeWaiting = await voChangeWaiting(sb, [...acceptedByPoItem.keys()]);
      if (changeWaiting) return refuseWithoutWriting(c, changeWaiting, 409);
      const remByPoItem = new Map<string, number>(
        ((poItems ?? []) as Array<{ id: string; qty: number; received_qty: number }>)
          .map((r) => [r.id, (r.qty ?? 0) - (r.received_qty ?? 0)]),
      );
      for (const [poItemId, accepted] of acceptedByPoItem) {
        const remaining = remByPoItem.get(poItemId) ?? 0;
        if (accepted > remaining) {
          return refuseWithoutWriting(c, { error: 'qty_exceeds_remaining', poItemId, requested: accepted, remaining }, 409);
        }
      }
    }
  }

  let grnNumber = await nextNumber(sb, 'GRN', 'grns', 'grn_number', c);

  /* Commander 2026-05-29 — New GRN now mirrors New PO's header, including a
     "Receive into" Warehouse picker. Persist the chosen warehouse on the grn
     header so the inventory-IN movement lands in the right warehouse.
     Warehouse-required guard (audit gap #6) — when the form omits a warehouse we
     no longer silently default to defaultWarehouseId (first, code-sorted =
     China/transit), which received goods into the wrong warehouse and left MRP
     for the real (MY) warehouse short. Resolve it from the PO-linked lines'
     single bound warehouse (the auto-resolution the post chokepoint honours);
     only if neither an explicit picker value nor a single PO-line warehouse is
     available do we reject with a plain 400. A manual GRN (no PO lines) must now
     carry an explicit warehouse — the intentional manual-receipt flow still
     works, it just can't land stock nowhere-in-particular. */
  {
    const x = await crossCompanySourceRefusal(sb, c, 'purchase_orders', [(body.purchaseOrderId as string | undefined) ?? null], 'po_number');
    if (x && 'loadError' in x) return refuseWithoutWriting(c, { error: 'load_failed', reason: x.loadError }, 500);
    if (x) return refuseWithoutWriting(c, x.blocked, 409);
  }

  /* The other half of "lines with no purchase_order_item_id are uncapped"
     (Wei Siang 2026-08-04, "包括 GR 那边也是"). Uncapped is right for a free
     receipt; it is not right for receiving THIS PO's own material without
     ticking the PO line off, because the stock goes in while the PO's
     received_qty does not move — so the same delivery can be received twice.
     Refused only when the named PO already orders that material. */
  {
    const unlinked = await findUnlinkedPoLines(
      sb,
      (body.purchaseOrderId as string | undefined) ?? null,
      null,
      items.map((it, idx) => ({
        lineRef: String(idx),
        itemCode: String(it.itemCode ?? ''),
        qty: Number(it.qtyAccepted ?? it.qtyReceived ?? 0),
        soItemId: (it.purchaseOrderItemId as string | undefined) ?? null,
      })),
    );
    const bad = unlinkedScanRefusal(unlinked, unlinkedPoLinesResponse);
    if (bad) return refuseWithoutWriting(c, bad, 409);
  }

  const headerWarehouseId = await resolveReceiveWarehouse(
    sb,
    (body.warehouseId as string | undefined) ?? null,
    items.map((it) => (it.purchaseOrderItemId as string | undefined) ?? null),
  );
  if (!headerWarehouseId) {
    return refuseWithoutWriting(c, { error: 'warehouse_required', message: 'Select a warehouse to receive the goods into.' }, 400);
  }

  const pf = await assertAuditWritable(sb, { entityType: 'GRN', action: 'CREATE', companyId: activeCompanyId(c) });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  const grnFx = await resolveGrnFx(sb, (body.purchaseOrderId as string | undefined) ?? null, body.currency, body.exchangeRate);
  /* R2 money-path guard (audit inventory-costing-integrity R2) — refuse a foreign
     GRN whose currency has no positive master rate and no operator-entered rate,
     rather than capitalising the raw foreign figure into the lot at 1:1. Applies
     to drafts too: a draft stored at the fallback 1 cannot be told apart from a
     deliberate 1 once written, so the create boundary is the only safe gate. */
  {
    const rateGuard = await assertForeignRatePostable(sb, { currency: grnFx.currency, operatorRate: body.exchangeRate, docLabel: 'GRN' });
    if (!rateGuard.ok) return refuseWithoutWriting(c, rateGuard.body, 422);
  }
  /* Doc-no collision retry (2026-07-14): two warehouse staff posting a GRN in
     the same company + YYMM both mint the same grn_number; without a retry the
     loser hits the UNIQUE grn_number (23505) and the receipt 500s. Lines key off
     the returned header.id, so a re-mint needs no child re-stamp. */
  let firstMint = true;
  const { data: header, error: hErr } = await insertWithDocNoRetry(
    async () => {
      if (firstMint) { firstMint = false; return grnNumber; }
      grnNumber = await nextNumber(sb, 'GRN', 'grns', 'grn_number', c);
      return grnNumber;
    },
    (dn) => sb.from('grns').insert({
    company_id: activeCompanyId(c),
    grn_number: dn,
    purchase_order_id: (body.purchaseOrderId as string | undefined) ?? null,
    supplier_id: body.supplierId,
    warehouse_id: headerWarehouseId,
    received_at: dateOrNull(body.receivedAt) ?? todayMyt(),
    delivery_note_ref: (body.deliveryNoteRef as string) ?? null,
    currency: grnFx.currency,
    exchange_rate: grnFx.exchange_rate,
    allocation_method: normalizeAllocationMethod(body.allocationMethod),
    notes: (body.notes as string) ?? null,
    /* ATOMICITY (2026-09-23) — ALWAYS insert DRAFT, even for a create-as-posted
       request. postGrnAndRollup below (run when !asDraft) is the ONE chokepoint
       that flips DRAFT -> POSTED and, in the SAME call, recounts the PO
       received_qty and writes stock IN. Inserting the row as POSTED here and
       posting in a separate step left a phantom POSTED GRN — status POSTED but no
       posted_at, no stock, no PO rollup — whenever the request died in between
       (HC-GRN-2609-118, the 2026-09-22 Worker crashes: the PO kept showing
       outstanding for goods the GRN said were received). A DRAFT left behind by
       such a death is inert and safe to retry or delete. */
    status: 'DRAFT',
    posted_at: null,
    created_by: user.id,
    }).select(`${HEADER}, company_id`).single(),
  );
  if (hErr) return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  const h = header as unknown as { id: string; grn_number: string; company_id: number };

  const rows = items.map((it) => {
    const qtyReceived = Number(it.qtyReceived ?? 0);
    const unitPriceSen = Number(it.unitPriceSen ?? 0);
    const discountSen = Number(it.discountSen ?? 0);
    return {
      grn_id: h.id,
      purchase_order_item_id: (it.purchaseOrderItemId as string | undefined) ?? null,
      material_kind: it.materialKind,
      item_code: it.itemCode,
      material_name: it.materialName,
      supplier_sku: (it.supplierSku as string | undefined) ?? null,
      qty_received: qtyReceived,
      qty_accepted: Number(it.qtyAccepted ?? it.qtyReceived ?? 0),
      qty_rejected: Number(it.qtyRejected ?? 0),
      rejection_reason: (it.rejectionReason as string | undefined) ?? null,
      unit_price_sen: unitPriceSen,
      discount_sen: discountSen,
      line_total_sen: Math.max(0, (qtyReceived * unitPriceSen) - discountSen),
      delivery_date: dateOrNull(it.deliveryDate),
      unit_cost_sen: Number(it.unitCostSen ?? 0),
      notes: (it.notes as string | undefined) ?? null,
      variants: it.variants ?? null,
      description: (it.description as string | undefined) ?? null,
      ...lineIdentityFields(grnGroupOf, it, buildVariantSummary),
      rack_id: (it.rackId as string | undefined) || null,
      ...zeroCostAckColumns(it, user.id),
    };
  });
  const { error: iErr } = await sb.from('grn_items').insert(stampCompany(rows, c));
  if (iErr) { await sb.from('grns').delete().eq('id', h.id); return c.json({ error: 'items_insert_failed', reason: iErr.message }, 500); }

  /* Post-insert over-receipt verification — the pre-check above is a read-then-
     write race (two concurrent receives both pass). Re-sum live received per PO
     line; if any now exceeds cap, THIS GRN broke it → delete it + 409.
     LEAK GUARD: skipped for a DRAFT — a draft consumes no PO headroom (it hasn't
     committed) and verifyGrnOverReceipt sums ALL non-cancelled lines (incl.
     DRAFT), so running it on a draft could falsely 409 it or count its lines
     against a sibling. The cap is re-verified at confirm time. */
  if (!asDraft) {
    const over = await verifyGrnOverReceipt(sb, h.id, items.map((it) => (it.purchaseOrderItemId as string | undefined) ?? null));
    if (over) {
      await sb.from('grn_items').delete().eq('grn_id', h.id);
      await sb.from('grns').delete().eq('id', h.id);
      return c.json({ error: 'qty_exceeds_remaining', poItemId: over.poItemId, requested: over.requested, remaining: over.remaining }, 409);
    }
  }

  /* LEAK GUARD (CRITICAL): a DRAFT GRN must NOT post — postGrnAndRollup is the
     single chokepoint that writes inventory IN + rolls up the PO received_qty.
     Skip it for a draft; the confirm transition (PATCH /:id/post) runs it. */
  let postRes: Awaited<ReturnType<typeof postGrnAndRollup>> | undefined;
  if (!asDraft) postRes = await postGrnAndRollup(sb, h.id, user.id, h.company_id);
  /* ATOMIC CREATE — the row was inserted DRAFT, so any post failure means the
     chokepoint did NOT flip it: it is still DRAFT with no stock and no PO
     rollup. Roll the whole create back rather than leave a half-made document.
     postGrnAndRollup only returns !ok BEFORE its status flip (zero-cost gate,
     a lost CAS, a not-found, or a DB error on the flip), so nothing it did needs
     unwinding beyond the rows this handler inserted. zero-cost keeps its own
     refusal message; every other reason surfaces so the operator retries instead
     of seeing a "posted" receipt that never posted. */
  if (postRes && !postRes.ok) {
    await sb.from('grn_items').delete().eq('grn_id', h.id);
    await sb.from('grns').delete().eq('id', h.id);
    if (postRes.zeroCost) {
      return refuseZeroCostReceipt(c, postRes.zeroCost, { nothingWritten: true });
    }
    if (postRes.reason === 'qty_exceeds_remaining') return c.json({ error: 'qty_exceeds_remaining', message: 'Another receipt already covers this Purchase Order line. Refresh and check the remaining qty.' }, 409);
    return c.json({ error: 'post_failed', reason: postRes.reason }, (postRes.status ?? 409) as 409 | 500);
  }
  await recomputeGrnTotals(sb, h.id);

  await recordGrnCreate(sb, c.get('houzsUser'), activeCompanyId(c), h.id, items.length);

  const srcPoIds = await sourcePoIdsForGrn(sb, h.id);
  const acBase = { companyId: activeCompanyId(c), docType: 'GR' as const, docNo: h.grn_number, docId: h.id, createdBy: c.get('houzsUser')?.id ?? null };
  if (srcPoIds.length) {
    await enqueueConvert(sb, { ...acBase, op: 'po_to_gr',
      from: srcPoIds.map((id) => ({ table: 'purchase_orders' as const, keyCol: 'id' as const, key: id })),
      to: { table: 'grns', keyCol: 'id', key: h.id } });
  } else {
    await recordParentlessCreate(sb, { ...acBase, missing: 'no source Purchase Order' });
  }

  const movementErrors = postRes && postRes.ok ? postRes.movementErrors : undefined;
  const recountError = postRes && postRes.ok ? postRes.recountError : undefined;
  return c.json({ id: h.id, grnNumber: h.grn_number, movementErrors: movementErrors?.length ? movementErrors : undefined, recountError }, 201);
});

export const createGrnFromPosHandler = async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const sb = c.get('supabase'); const user = c.get('user');
  let body: { purchaseOrderIds?: string[]; deliveryNoteRef?: string; notes?: string };
  try { body = (await c.req.json()) as typeof body; } catch { return refuseWithoutWriting(c, { error: 'invalid_json' }, 400); }
  const poIds = body.purchaseOrderIds ?? [];
  if (poIds.length === 0) return refuseWithoutWriting(c, { error: 'po_ids_required' }, 400);

  const { data: pos, error: poErr } = await scopeToCompany(sb.from('purchase_orders')
    .select('id, po_number, supplier_id, status, on_hold, currency')
    .in('id', poIds), c);
  if (poErr) return refuseWithoutWriting(c, { error: 'load_failed', reason: poErr.message }, 500);
  const poList = (pos ?? []) as Array<{ id: string; po_number: string; supplier_id: string; status: string; on_hold: boolean | null; currency?: string | null }>;
  if (poList.length === 0) return refuseWithoutWriting(c, { error: 'pos_not_found' }, 404);

  /* Receivable-PO guard (audit gap #5) — a batch-convert may only receive POs
     that are still open for receipt. Without this a DRAFT / CANCELLED /
     already-RECEIVED PO could be converted to a GRN and write stock IN. Mirrors
     the 409 `/from-po-items` already enforces per pick. */
  const notReceivable = poList.find((p) => !isReceivablePo(p));
  if (notReceivable) {
    return refuseWithoutWriting(c, { error: 'po_not_receivable', poId: notReceivable.id, status: notReceivable.status, onHold: isDocumentHeld(notReceivable) }, 409);
  }

  const supplierIds = new Set(poList.map((p) => p.supplier_id));
  if (supplierIds.size > 1) {
    return refuseWithoutWriting(c, { error: 'mixed_suppliers', message: 'All selected POs must be from the same supplier' }, 400);
  }
  const supplierId = [...supplierIds][0]!;
  if (await inHouseReceiptRefused(sb, c, supplierId, poList.map((p) => p.id))) return refuseWithoutWriting(c, IN_HOUSE_PO_REFUSAL, 409);

  const { data: items, error: itemsErr } = await scopeToCompany(sb.from('purchase_order_items')
    .select('id, purchase_order_id, material_kind, item_code, material_name, qty, received_qty, unit_price_sen, ' +
      'item_group, description, description2, uom, variants, gap_inches, divan_height_inches, divan_price_sen, ' +
      'leg_height_inches, leg_price_sen, custom_specials, line_suffix, special_order_price_sen, discount_sen, unit_cost_sen, delivery_date, ' +
      'supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4')
    .in('purchase_order_id', poIds), c);
  if (itemsErr) return refuseWithoutWriting(c, { error: 'lookup_failed', reason: itemsErr.message }, 500);
  const itemList = ((items ?? []) as unknown as Array<{
    id: string; purchase_order_id: string; material_kind: string; item_code: string;
    material_name: string; qty: number; received_qty: number; unit_price_sen: number;
    item_group?: string | null; description?: string | null; description2?: string | null;
    uom?: string; variants?: unknown; gap_inches?: number | null;
    divan_height_inches?: number | null; divan_price_sen?: number;
    leg_height_inches?: number | null; leg_price_sen?: number;
    custom_specials?: unknown; line_suffix?: string | null; special_order_price_sen?: number;
    discount_sen?: number; unit_cost_sen?: number; delivery_date?: string | null;
    supplier_delivery_date_2?: string | null;
    supplier_delivery_date_3?: string | null;
    supplier_delivery_date_4?: string | null;
  }>).filter((it) => it.qty - (it.received_qty ?? 0) > 0);

  if (itemList.length === 0) return refuseWithoutWriting(c, { error: 'nothing_outstanding', message: 'No outstanding lines came back for this PO. Open it and check its received balance before treating it as received in full.' }, 400);

  const changeWaiting = await voChangeWaiting(sb, itemList.map((it) => it.id));
  if (changeWaiting) return refuseWithoutWriting(c, changeWaiting, 409);

  {
    const unknownCodes = await unknownProductCodeRefusal(sb, itemList.map((it) => ({ code: it.item_code, kind: it.material_kind })), activeCompanyId(c));
    if (unknownCodes) return refuseWithoutWriting(c, unknownCodes, 409);
  }

  /* Warehouse-required guard (audit gap #6) — this batch-convert never set a
     header warehouse and relied on postGrnAndRollup's defaultWarehouseId
     fallback, so POs whose lines carry no (or mixed) warehouse binding silently
     received into the first (China/transit) warehouse. Bind the single warehouse
     the PO lines resolve to; reject when they don't (there is no picker on this
     flow — fix the PO line binding or receive per-warehouse instead). */
  const batchWarehouseId = await resolveReceiveWarehouse(sb, null, itemList.map((it) => it.id));
  if (!batchWarehouseId) {
    return refuseWithoutWriting(c, { error: 'warehouse_required', message: 'These purchase orders have no single receive-into warehouse. Set the warehouse on the PO lines, or receive them per warehouse.' }, 400);
  }

  const pf = await assertAuditWritable(sb, { entityType: 'GRN', action: 'CREATE', companyId: activeCompanyId(c) });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  const d = new Date();
  const yymm = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const cp = companyDocPrefix(c);
  let grnNumber = await mintMonthlyDocNo(sb, 'grns', 'grn_number', `${cp}GRN-${yymm}`);

  const poNumbersJoined = poList.map((p) => p.po_number).join(', ');
  const batchFx = await resolveGrnFx(sb, poList[0]!.id, poList[0]!.currency ?? undefined, undefined);
  /* R2 money-path guard — the batch-from-POs GRN inherits the PO currency with no
     operator rate; refuse it if that currency has no positive master rate (would
     capitalise the raw foreign figure at 1:1). Checked before the single insert. */
  {
    const rateGuard = await assertForeignRatePostable(sb, { currency: batchFx.currency, operatorRate: undefined, docLabel: 'GRN' });
    if (!rateGuard.ok) return refuseWithoutWriting(c, rateGuard.body, 422);
  }
  let firstMint = true;
  const { data: header, error: hErr } = await insertWithDocNoRetry(
    async () => {
      if (firstMint) { firstMint = false; return grnNumber; }
      grnNumber = await mintMonthlyDocNo(sb, 'grns', 'grn_number', `${cp}GRN-${yymm}`);
      return grnNumber;
    },
    (dn) => sb.from('grns').insert({
    company_id: activeCompanyId(c),
    grn_number: dn,
    purchase_order_id: poList[0]!.id,
    supplier_id: supplierId,
    warehouse_id: batchWarehouseId,
    received_at: todayMyt(),
    delivery_note_ref: body.deliveryNoteRef ?? null,
    currency: batchFx.currency,
    exchange_rate: batchFx.exchange_rate,
    allocation_method: normalizeAllocationMethod((body as { allocationMethod?: unknown }).allocationMethod),
    notes: `Batch-converted from ${poList.length} POs: ${poNumbersJoined}${body.notes ? ` · ${body.notes}` : ''}`,
    status: 'POSTED',
    posted_at: new Date().toISOString(),
    created_by: user.id,
    }).select('id, grn_number, company_id').single(),
  );
  if (hErr) return c.json({ error: 'insert_failed', reason: hErr.message }, 500);
  const h = header as unknown as { id: string; grn_number: string; company_id: number };

  const rows = itemList.map((it) => {
    const qtyReceived = it.qty - (it.received_qty ?? 0);
    const discountSen = lineDiscountShare(it.discount_sen ?? 0, it.qty, it.received_qty, qtyReceived);
    return {
      grn_id: h.id,
      purchase_order_item_id: it.id,
      material_kind: it.material_kind,
      item_code: it.item_code,
      material_name: it.material_name,
      qty_received: qtyReceived,
      qty_accepted: qtyReceived,
      qty_rejected: 0,
      unit_price_sen: it.unit_price_sen,
      line_total_sen: Math.max(0, (qtyReceived * it.unit_price_sen) - discountSen),
      unit_cost_sen: it.unit_cost_sen ?? 0,
      item_group: it.item_group ?? null,
      description: it.description ?? null,
      description2: it.description2 ?? null,
      uom: it.uom ?? 'UNIT',
      variants: it.variants ?? null,
      gap_inches: it.gap_inches ?? null,
      divan_height_inches: it.divan_height_inches ?? null,
      divan_price_sen: it.divan_price_sen ?? 0,
      leg_height_inches: it.leg_height_inches ?? null,
      leg_price_sen: it.leg_price_sen ?? 0,
      custom_specials: it.custom_specials ?? null,
      line_suffix: it.line_suffix ?? null,
      special_order_price_sen: it.special_order_price_sen ?? 0,
      discount_sen: discountSen,
      delivery_date: effectiveDelivery(
        it.delivery_date,
        it.supplier_delivery_date_2,
        it.supplier_delivery_date_3,
        it.supplier_delivery_date_4,
      ),
    };
  });
  const { error: iErr } = await sb.from('grn_items').insert(stampCompany(rows, c));
  if (iErr) {
    await sb.from('grns').delete().eq('id', h.id);
    if (isPoLineOverReceived(iErr)) return c.json({ error: 'qty_exceeds_remaining', message: 'Another receipt already covers these Purchase Order lines. Refresh the picker and try again.', reason: iErr.message }, 409);
    return c.json({ error: 'items_insert_failed', reason: iErr.message }, 500);
  }

  {
    const over = await verifyGrnOverReceipt(sb, h.id, itemList.map((it) => it.id));
    if (over) {
      await sb.from('grn_items').delete().eq('grn_id', h.id);
      await sb.from('grns').delete().eq('id', h.id);
      return c.json({ error: 'qty_exceeds_remaining', poItemId: over.poItemId, requested: over.requested, remaining: over.remaining }, 409);
    }
  }

  const postRes = await postGrnAndRollup(sb, h.id, user.id, h.company_id);
  if (!postRes.ok && postRes.zeroCost) {
    await sb.from('grn_items').delete().eq('grn_id', h.id);
    await sb.from('grns').delete().eq('id', h.id);
    return refuseZeroCostReceipt(c, postRes.zeroCost, { nothingWritten: true });
  }
  await recomputeGrnTotals(sb, h.id);

  await recordGrnCreate(
    sb, c.get('houzsUser'), activeCompanyId(c), h.id, itemList.length,
    `Batch-converted from ${poList.length} PO${poList.length === 1 ? '' : 's'}: ${poNumbersJoined}`,
  );

  const ac = poList.length ? await enqueueConvert(sb, {
      companyId: activeCompanyId(c),
      op: 'po_to_gr',
      from: poList.map((po) => ({ table: 'purchase_orders' as const, keyCol: 'id', key: po.id })),
      to: { table: 'grns', keyCol: 'id', key: h.id },
      docType: 'GR',
      docNo: h.grn_number,
      docId: h.id,
      createdBy: c.get('houzsUser')?.id ?? null,
  }) : null;

  const movementErrors = postRes.ok ? postRes.movementErrors : undefined;
  const recountError = postRes.ok ? postRes.recountError : undefined;
  return c.json({ id: h.id, grnNumber: h.grn_number, poCount: poList.length, lineCount: itemList.length, movementErrors: movementErrors?.length ? movementErrors : undefined, recountError, ...(ac?.problems.length ? { acNotSent: ac.problems } : {}) }, 201);
};
grns.post('/from-pos', createGrnFromPosHandler);

export const postGrnHandler = async (c: any) => {
  const sb = c.get('supabase'); const id = c.req.param('id'); const user = c.get('user');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return refuseWithoutWriting(c, co.refusal, 409);
  const { data: cur } = await scopeToCompanyId(sb.from('grns')
    .select('id, status, posted_at, grn_number, warehouse_id, total_sen').eq('id', id), co.companyId).maybeSingle();
  if (!cur) return refuseWithoutWriting(c, NOT_THIS_COMPANY, 404);
  const row = cur as {
    id: string; status: string; posted_at: string | null;
    grn_number: string; warehouse_id: string | null; total_sen: number | null;
  };
  if (row.status === 'POSTED') {
    return c.json({ grn: row });
  }
  if (row.status === 'CANCELLED' || row.status === 'CLOSED') {
    return refuseWithoutWriting(c, { error: 'cannot_confirm', message: `GRN is ${row.status} — cannot confirm.` }, 409);
  }

  const { data: gLines } = await sb.from('grn_items')
    .select('purchase_order_item_id').eq('grn_id', id);
  const poItemIds = ((gLines ?? []) as Array<{ purchase_order_item_id: string | null }>)
    .map((l) => l.purchase_order_item_id);
  const changeWaiting = await voChangeWaiting(sb, poItemIds);
  if (changeWaiting) return refuseWithoutWriting(c, changeWaiting, 409);
  const over = await verifyGrnOverReceipt(sb, id, poItemIds);
  if (over) {
    return refuseWithoutWriting(c, { error: 'qty_exceeds_remaining', poItemId: over.poItemId, requested: over.requested, remaining: over.remaining }, 409);
  }

  const pf = await assertAuditWritable(sb, { entityType: 'GRN', entityId: id, action: 'POST', companyId: activeCompanyId(c) });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  const res = await postGrnAndRollup(sb, id, user.id, co.companyId, row.status);
  if (!res.ok) {
    if (res.zeroCost) return refuseZeroCostReceipt(c, res.zeroCost, { nothingWritten: true });
    if (res.status === 409) {
      const { data: now } = await scopeToCompanyId(sb.from('grns')
        .select('id, status, posted_at, total_sen').eq('id', id), co.companyId).maybeSingle();
      return c.json({ error: 'cannot_confirm', reason: res.reason, grn: now ?? undefined }, 409);
    }
    return c.json({ error: 'post_failed', reason: res.reason }, res.status === 404 ? 404 : 500);
  }
  await recomputeGrnTotals(sb, id);
  const { data } = await scopeToCompanyId(sb.from('grns').select('id, status, posted_at, total_sen').eq('id', id), co.companyId).single();

  const postedGrn = data as unknown as { total_sen: number | null } | null;
  await recordEntityAudit(sb, {
    entityType: 'GRN',
    entityId: id,
    entityDocNo: row.grn_number,
    action: 'POST',
    actor: c.get('houzsUser'),
    companyId: activeCompanyId(c),
    statusSnapshot: 'POSTED',
    note: res.movementErrors?.length
      ? `Stock IN reported errors: ${res.movementErrors.join('; ')}`
      : undefined,
    fieldChanges: compactChanges([
      ...statusChange(row.status, 'POSTED'),
      fieldChange('warehouseId', null, row.warehouse_id),
      fieldChange('totalSen', row.total_sen, postedGrn?.total_sen ?? null),
      fieldChange('lineCount', null, poItemIds.length),
    ]),
  });

  try {
    const grnScanNote = noteGrnScanAccepted(getSupabaseService(c.env), row.grn_number);
    try { c.executionCtx.waitUntil(grnScanNote); }
    catch { /* non-Workers runtime (tests) — let the floating promise run */ }
  } catch { /* learning is best-effort (e.g. no service client configured) — never blocks the post */ }

  return c.json({ grn: data, movementErrors: res.movementErrors?.length ? res.movementErrors : undefined, recountError: res.recountError });
};
grns.patch('/:id/post', postGrnHandler);

export const createGrnsFromPoItemsHandler = async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  // company-scope: the source load, the active-company stamp and the doc-no
  // prefix all happen inside createDraftGrnsFromPoItemsCore (scoped to this
  // company via the wired context); every by-id write below acts only on a draft
  // id THAT core just created and returned for this company, and postGrnAndRollup
  // re-scopes by the header's own company_id — no caller-supplied id is touched.
  const coreRes = await createDraftGrnsFromPoItemsCore({
    req: { json: () => c.req.json() },
    get: ((key: 'supabase' | 'user' | 'companyId' | 'allowedCompanyIds' | 'companyCode') =>
      c.get(key as 'supabase')) as unknown as GrnFromPoItemsContext['get'],
  });
  if (!coreRes.ok) return refuseWithoutWriting(c, coreRes.body, coreRes.status);

  const sb = c.get('supabase'); const user = c.get('user');
  const created: Array<{ id: string; grnNumber: string; purchaseOrderId: string; poNumber: string; lineCount: number; posted?: boolean; postError?: string; movementErrors?: string[]; recountError?: string }> = [];
  const overReceipt = coreRes.overReceipt;
  let zeroCostRefusal: ZeroCostRefusal | null = null;
  let dbCapRefused = false;

  for (const draft of coreRes.created) {
    const postRes = await postGrnAndRollup(sb, draft.id, user.id, draft.companyId);
    if (!postRes.ok && postRes.zeroCost) {
      await sb.from('grn_items').delete().eq('grn_id', draft.id);
      await sb.from('grns').delete().eq('id', draft.id);
      zeroCostRefusal = postRes.zeroCost;
      continue;
    }
    if (!postRes.ok && postRes.reason === 'qty_exceeds_remaining') {
      await scopeToCompanyId(sb.from('grn_items').delete().eq('grn_id', draft.id), draft.companyId);
      await scopeToCompanyId(sb.from('grns').delete().eq('id', draft.id), draft.companyId);
      dbCapRefused = true;
      continue;
    }
    if (!postRes.ok) {
      // Post failed — leave the GRN as DRAFT (it's created), report counts.
      // Don't delete — commander can inspect and post manually.
    }
    await recordGrnCreate(
      sb, c.get('houzsUser'), activeCompanyId(c), draft.id, draft.lineCount,
      `Received from ${draft.poNumbers.join(', ')}`,
    );

    const bucketPoIds = draft.poIds.length ? draft.poIds : (draft.primaryPoId ? [draft.primaryPoId] : []);
    const bucketAc = bucketPoIds.length ? await enqueueConvert(sb, {
        companyId: activeCompanyId(c),
        op: 'po_to_gr',
        from: bucketPoIds.map((id) => ({ table: 'purchase_orders' as const, keyCol: 'id', key: id })),
        to: { table: 'grns', keyCol: 'id', key: draft.id },
        docType: 'GR',
        docNo: draft.grnNumber,
        docId: draft.id,
        createdBy: c.get('houzsUser')?.id ?? null,
    }) : null;
    const postFailReason = postRes.ok ? undefined : postRes.reason;
    const bucketMovementErrors = postRes.ok ? postRes.movementErrors : undefined;
    const bucketRecountError = postRes.ok ? postRes.recountError : undefined;
    created.push({
      id: draft.id, grnNumber: draft.grnNumber,
      purchaseOrderId: draft.primaryPoId, poNumber: draft.poNumbers.join(', '),
      lineCount: draft.lineCount,
      posted: postRes.ok,
      ...(postFailReason ? { postError: postFailReason } : {}),
      ...(bucketMovementErrors?.length ? { movementErrors: bucketMovementErrors } : {}),
      ...(bucketRecountError ? { recountError: bucketRecountError } : {}),
      ...(bucketAc?.problems.length ? { acNotSent: bucketAc.problems } : {}),
    });
  }

  if (zeroCostRefusal) {
    return refuseZeroCostReceipt(c, { ...zeroCostRefusal, created }, { nothingWritten: created.length === 0 });
  }

  if (dbCapRefused && !overReceipt) {
    return c.json({ error: 'qty_exceeds_remaining', message: 'Another receipt already covers these Purchase Order lines. Refresh the picker and try again.', created }, 409);
  }
  if (overReceipt) {
    return c.json({
      error: 'qty_exceeds_remaining',
      poItemId: overReceipt.poItemId,
      requested: overReceipt.requested,
      remaining: overReceipt.remaining,
      created,
    }, 409);
  }

  return c.json({ created, total: created.length }, 201);
};
grns.post('/from-po-items', createGrnsFromPoItemsHandler);

mountHoldRoute(grns, 'grn');

export const cancelGrnCommand = async (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Hono's context, as everywhere else in this file.
  c: any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the pg command client is a PostgREST-shaped shim, not a SupabaseClient; typing it honestly needs schema.pg.ts to cover the SCM tables (drizzle-kit pull), the upstream fix ci.yml's lint job names. Same shape as the line DELETE below.
  sb: any,
) => {
  const cancelErrors: string[] = [];
  const id = c.req.param('id');
  const user = c.get('user');

  const co = requireActiveCompanyId(c);
  if (!co.ok) return refuseWithoutWriting(c, co.refusal, 409);

  const { data: cur, error: readErr } = await scopeToCompanyId(sb.from('grns')
    .select('id, status, grn_number, warehouse_id, migrated_no_stock')
    .eq('id', id), co.companyId).maybeSingle();
  if (readErr) return refuseWithoutWriting(c, { error: 'load_failed', reason: readErr.message }, 500);
  if (!cur) return refuseWithoutWriting(c, NOT_THIS_COMPANY, 404);
  const head = cur as {
    id: string; status: string; grn_number: string; warehouse_id: string | null;
    migrated_no_stock?: boolean | null;
  };
  /* SECOND LEAK GUARD, the twin of the DRAFT one below: a migrated receipt is
     POSTED but posted no stock, so un-posting it takes real units off the shelf.
     lib/migrated-no-stock.ts carries the rule and why the on-hand guard below
     cannot see it. */
  const siteFlag = await readGrnSiteFlag(sb, id);
  if (siteFlag === 'unknown') return refuseWithoutWriting(c, SITE_FLAG_UNREADABLE, 503);
  const migratedNoStock = !grnBooksStock(siteFlag, isMigratedNoStock(head));
  if (head.status === 'CANCELLED') {
    const { data } = await scopeToCompanyId(sb.from('grns').select(HEADER).eq('id', id), co.companyId).maybeSingle();
    return c.json({ grn: data ?? { id, status: 'CANCELLED' } });
  }

  const pf = await assertAuditWritable(sb, { entityType: 'GRN', entityId: id, action: 'CANCEL', companyId: activeCompanyId(c) });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  const recountPoAndRewalk = async (poItemIds: Array<string | null>) => {
    try {
      const recount = await recomputePoReceived(sb, poItemIds);
      if (!recount.ok) {
        cancelErrors.push(
          `PO recount FAILED: ${recount.reason ?? 'unknown'}. The GRN is cancelled but its PO lines ` +
          'still show the goods as received — reopen and re-save the PO, or run the recount.',
        );
      }
    } catch (e) {
      cancelErrors.push(`PO recount threw: ${(e as Error)?.message ?? 'unknown'}`);
    }
    await scheduleStockAllocationAfterCommand(c, sb, `grn-cancel:${id}`);
  };

  if (head.status === 'DRAFT') {
    const { data } = await scopeToCompanyId(sb.from('grns')
      .update({ status: 'CANCELLED', updated_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'DRAFT'), co.companyId).select(HEADER).maybeSingle();
    await recordEntityAudit(sb, {
      entityType: 'GRN',
      entityId: id,
      entityDocNo: head.grn_number,
      action: 'CANCEL',
      actor: c.get('houzsUser'),
      companyId: activeCompanyId(c),
      statusSnapshot: 'CANCELLED',
      note: 'Draft GRN — nothing was received, so nothing was reversed',
      fieldChanges: statusChange('DRAFT', 'CANCELLED'),
    });
    const { data: draftLines, error: draftLinesErr } = await sb.from('grn_items')
      .select('purchase_order_item_id').eq('grn_id', id);
    if (draftLinesErr) {
      cancelErrors.push(`PO recount skipped: could not read the GRN lines (${draftLinesErr.message}).`);
    } else {
      await recountPoAndRewalk(((draftLines ?? []) as Array<{ purchase_order_item_id: string | null }>)
        .map((l) => l.purchase_order_item_id));
    }
    return c.json({ grn: data ?? { id, status: 'CANCELLED' }, ...(cancelErrors.length ? { cancelErrors } : {}) });
  }

  const childLock = await grnHasDownstream(sb, id);
  if (childLock) return refuseWithoutWriting(c, childLock, 409);

  const { data: lines } = await sb.from('grn_items')
    .select('purchase_order_item_id, qty_accepted, item_code, material_name, unit_price_sen, item_group, variants')
    .eq('grn_id', id);
  const lineList = markCatalogService((lines ?? []) as Array<{
    purchase_order_item_id: string | null; qty_accepted: number;
    item_code: string; material_name: string | null; unit_price_sen: number | null;
    item_group?: string | null; variants?: VariantAttrs | null;
  }>, await catalogServiceCodes(sb, co.companyId, ((lines ?? []) as Array<{ item_code: string }>).map((l) => l.item_code)));

  /* Skipped for a migrated receipt for the reason the guard already skips
     service lines: with no IN to reverse, "already consumed" names a cause that
     does not exist and would make the document permanently un-cancellable. */
  if (!migratedNoStock) {
    const consumedLock = await grnReverseWouldGoNegative(sb, head.warehouse_id, lineList, id);
    if (consumedLock) return refuseWithoutWriting(c, consumedLock, 409);
  }

  /* Bug #3/#11 — ATOMIC single ACTIVE→CANCELLED transition. The conditional
     UPDATE excludes CANCELLED so two concurrent cancels race on the row and
     only ONE flips it (the other gets no row back → idempotent no-op), so the
     inventory reversal + PO recount below run exactly once, never double. */
  const { data: updRow, error: updErr } = await scopeToCompanyId(sb.from('grns')
    .update({ status: 'CANCELLED', updated_at: new Date().toISOString() })
    .eq('id', id).neq('status', 'CANCELLED'), co.companyId).select('id').maybeSingle();
  if (updErr) return c.json({ error: 'cancel_failed', reason: updErr.message }, 500);
  if (!updRow) {
    const { data } = await scopeToCompanyId(sb.from('grns').select(HEADER).eq('id', id), co.companyId).maybeSingle();
    return c.json({ grn: data ?? { id, status: 'CANCELLED' } });
  }

  await recordEntityAudit(sb, {
    entityType: 'GRN',
    entityId: id,
    entityDocNo: head.grn_number,
    action: 'CANCEL',
    actor: c.get('houzsUser'),
    companyId: activeCompanyId(c),
    statusSnapshot: 'CANCELLED',
    note: migratedNoStock
      ? (siteFlag === 'site'
        ? `Site receipt (${lineList.length} line(s)) — received at the customer's unit, no stock was posted, so none was reversed`
        : `Migrated AutoCount paperwork (${lineList.length} line(s)) — no stock was posted by this receipt, so none was reversed`)
      : `Reversing receipt of ${lineList.length} line(s)`,
    fieldChanges: compactChanges([
      ...statusChange(head.status, 'CANCELLED'),
      fieldChange('warehouseId', null, head.warehouse_id),
      fieldChange('qtyReversed', null, migratedNoStock
        ? 0
        : lineList.reduce((s, l) => s + Number(l.qty_accepted ?? 0), 0)),
    ]),
  });

  try {
    const warehouseId = migratedNoStock
      ? null
      : head.warehouse_id ?? (await defaultWarehouseId(sb, activeCompanyId(c)));
    if (warehouseId) {
      const batchByItem = await resolvePoBatchByItem(sb, lineList.map((it) => it.purchase_order_item_id));
      const movements = buildGrnCancelReversals(lineList, batchByItem, {
        warehouseId, grnId: id, grnNumber: head.grn_number, performedBy: user.id,
      });
      if (movements.length > 0) {
        /* CHECKED. writeMovements NEVER THROWS — it logs and returns {ok:false}
           — so the enclosing best-effort catch caught nothing, and discarding the
           result left phantom received stock on the shelf behind a 200. The
           CANCEL audit row records the cancel, never the failed reversal. */
        const wrote = await writeMovements(sb, movements, activeCompanyId(c));
        if (!wrote.ok) {
          cancelErrors.push(
            `Stock reversal FAILED (${movements.length} row(s)): ${wrote.reason ?? 'unknown'}. ` +
            'The GRN is cancelled but its received stock is still on hand — run /inventory/reconcile.',
          );
        }
      }
    }
  } catch { /* best-effort: never un-cancel on a movement failure */ }

  if (!migratedNoStock) {
    try {
      const { reverseGrnRacks } = await import('../lib/grn-rack-sync');
      await reverseGrnRacks(sb, id, head.grn_number, user.id);
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[grn-rack] reverse failed:', e); }
  }

  await recountPoAndRewalk(lineList.map((it) => it.purchase_order_item_id));

  const { data } = await sb.from('grns').select(HEADER).eq('id', id).maybeSingle();

  await enqueueCancel(sb, {
    companyId: activeCompanyId(c),
    docType: 'GR',
    docNo: head.grn_number ?? id,
    docId: id,
    self: { table: 'grns', keyCol: 'id', key: id },
    createdBy: c.get('houzsUser')?.id ?? null,
  });

  return c.json({ grn: data ?? { id, status: 'CANCELLED' }, ...(cancelErrors.length ? { cancelErrors } : {}) });
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see cancelGrnCommand.
grns.patch('/:id/cancel', async (c) => runScmPgCommand(c, async (sb: any) => cancelGrnCommand(c, sb)));

grns.patch('/:id', async (c) => {
  const id = c.req.param('id');
  /* company-scope: prove the GRN is ours BEFORE anything below touches it. Every
     write keys on the caller-supplied uuid, so the status and downstream guards
     are real but company-blind — and a header write can relocate stock. */
  {
    const { data: own, error: ownErr } = await scopeToCompany(
      c.get('supabase').from('grns').select('id').eq('id', id), c,
    ).maybeSingle();
    if (ownErr) return refuseWithoutWriting(c, { error: 'lookup_failed', reason: ownErr.message }, 500);
    if (!own) return refuseWithoutWriting(c, { error: 'not_found' }, 404);
  }
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; } catch { return refuseWithoutWriting(c, { error: 'invalid_json' }, 400); }
  const sb = c.get('supabase');
  const user = c.get('user');

  /* Multi-company: the service-role client bypasses RLS, so the app-level
     predicate is the ONLY isolation. This PATCH's read + UPDATE were unscoped
     until the 2026-08-10 audit hardened them (the GET was done first). */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return refuseWithoutWriting(c, co.refusal, 409);

  const { data: beforeRow } = await scopeToCompanyId(sb.from('grns')
    .select(`${GRN_AUDIT_SELECT}, migrated_no_stock`).eq('id', id), co.companyId).maybeSingle();
  if (!beforeRow) return refuseWithoutWriting(c, NOT_THIS_COMPANY, 404);
  const before = (beforeRow ?? {}) as unknown as Record<string, unknown>;

  /* Header inherited-field lock (owner 2026-08-20, §8 GAP-1; grn-inherited-lock.ts):
     supplier + costing basis freeze once a live PI/PR exists. Runs before the
     relocation block so a locked edit writes nothing. */
  const grnHeaderLocked = grnHeaderInheritedChanges(body, before, GRN_AUDIT_FIELDS);
  if (grnHeaderLocked.length > 0 && (await grnHasDownstream(sb, id))) {
    return refuseWithoutWriting(c, grnHeaderInheritedRefusal(grnHeaderLocked), 409);
  }

  /* Before the relocation block below, which writes inventory movements — those
     are a real stock change, so the last honest refusal point is above them, not
     above the header UPDATE further down. */
  const pf = await assertAuditWritable(sb, {
    entityType: 'GRN', entityId: id, action: 'UPDATE',
    companyId: (before.company_id as number | null) ?? activeCompanyId(c),
  });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  /* Warehouse relocation — a posted GRN pushed its IN stock into the OLD
     warehouse, so a warehouse change must physically move it: OUT of old + IN to
     new, same cost + source-PO batch. Same downstream-consumption guard as cancel
     (block if the old-warehouse stock was already shipped); best-effort alloc
     re-walk after. */
  /* …unless the receipt is migrated paperwork, which pushed NO stock into the
     old warehouse. The OUT/IN pair would drain units it never delivered there
     and mint them elsewhere — company-wide on-hand nets to zero, which is why
     it would go unnoticed. lib/migrated-no-stock.ts. */
  const siteFlag = await readGrnSiteFlag(sb, id);
  if (siteFlag === 'unknown') return refuseWithoutWriting(c, SITE_FLAG_UNREADABLE, 503);
  const migratedNoStock = !grnBooksStock(siteFlag, isMigratedNoStock(before as { migrated_no_stock?: boolean | null }));
  if (body.warehouseId !== undefined && !migratedNoStock) {
    const c0 = (beforeRow ?? null) as unknown as { grn_number: string; status: string | null; warehouse_id: string | null; exchange_rate?: string | number | null } | null;
    const oldWh = c0?.warehouse_id ?? null;
    const newWh = (body.warehouseId as string | null) ?? null;
    if (c0 && (c0.status ?? '').toUpperCase() === 'POSTED' && newWh && oldWh && newWh !== oldWh) {
      const { data: lines } = await sb.from('grn_items')
        .select('purchase_order_item_id, qty_accepted, item_code, material_name, unit_price_sen, item_group, variants')
        .eq('grn_id', id);
      const rawLines = (lines ?? []) as Array<{
        purchase_order_item_id: string | null; qty_accepted: number;
        item_code: string; material_name: string | null; unit_price_sen: number | null;
        item_group?: string | null; variants?: VariantAttrs | null;
      }>;
      const lineList = markCatalogService(rawLines, await catalogServiceCodes(sb, activeCompanyId(c), rawLines.map((l) => l.item_code)));
      const consumedLock = await grnReverseWouldGoNegative(sb, oldWh, lineList, id);
      if (consumedLock) return refuseWithoutWriting(c, consumedLock, 409);
      const batchByItem = await resolvePoBatchByItem(sb, lineList.map((it) => it.purchase_order_item_id));

      const { data: priorIns, error: priorInsErr } = await sb.from('inventory_movements')
        .select('item_code, variant_key, unit_cost_sen')
        .eq('source_doc_type', 'GRN')
        .eq('source_doc_id', id)
        .eq('movement_type', 'IN');
      if (priorInsErr) return refuseWithoutWriting(c, { error: 'lookup_failed', reason: priorInsErr.message }, 500);
      const landedByBucket = new Map<string, number>();
      for (const m of ((priorIns ?? []) as Array<{ item_code: string; variant_key: string | null; unit_cost_sen: number | null }>)) {
        const cost = Number(m.unit_cost_sen ?? 0);
        if (cost > 0) landedByBucket.set(`${m.item_code}::${m.variant_key ?? ''}`, cost);
      }

      const movements = lineList
        .filter((it) => !isServiceLine({ itemGroup: it.item_group ?? null, itemCode: it.item_code }))
        .filter((it) => (it.qty_accepted ?? 0) > 0)
        .flatMap((it) => {
          const variant_key = computeVariantKey(it.item_group, it.variants ?? null);
          const batch_no = it.purchase_order_item_id ? (batchByItem.get(it.purchase_order_item_id) ?? null) : null;
          const base = {
            item_code: it.item_code, variant_key, product_name: it.material_name,
            qty: it.qty_accepted, source_doc_type: 'GRN' as const, source_doc_id: id,
            source_doc_no: c0.grn_number, batch_no, performed_by: user?.id,
          };
          return [
            { ...base, movement_type: 'OUT' as const, warehouse_id: oldWh, notes: 'GRN warehouse changed — out of old warehouse' },
            {
              ...base,
              movement_type: 'IN' as const,
              warehouse_id: newWh,
              unit_cost_sen: landedByBucket.get(`${it.item_code}::${variant_key}`)
                ?? toMyrSen(Number(it.unit_price_sen ?? 0), c0?.exchange_rate ?? 1),
              notes: 'GRN warehouse changed — into new warehouse',
            },
          ];
        });
      if (movements.length > 0) {
        try {
          await writeMovements(sb, movements, activeCompanyId(c));
          await reconcileUncostedAfterIn(sb, movements, user?.id ?? null);
          try {
            const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
            await queueAllocationRecompute(sb, 'post-grn-relocate');
          } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-grn-relocate failed:', e); }
        } catch (e) {
          return c.json({ error: 'relocate_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
        }
      }
    }
  }

  const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
  for (const [from, to] of [
    ['supplierId', 'supplier_id'], ['receivedAt', 'received_at'], ['notes', 'notes'],
    ['deliveryNoteRef', 'delivery_note_ref'], ['warehouseId', 'warehouse_id'], ['currency', 'currency'],
  ] as const) {
    if (body[from] !== undefined) updates[to] = body[from];
  }
  if (updates.currency !== undefined) updates.currency = normalizeCurrency(updates.currency);
  /* R2 EDIT-PATH GUARD (2026-07-30) — flipping this GRN to a foreign currency with no
     rate anywhere would leave exchange_rate at the 1 it holds because the GRN used to
     be ringgit, and capitalise the raw foreign figure into the lot. The create
     boundary has been guarded since the R2 fix; this is the same hole reached by
     editing. Fires ONLY on a real flip to a non-MYR code — an all-MYR GRN and any
     edit that does not touch the currency are untouched. */
  {
    const rateGuard = await assertForeignRatePatchable(sb, {
      fromCurrency: before.currency,
      toCurrency: updates.currency,
      operatorRate: body.exchangeRate,
      docLabel: 'GRN',
    });
    if (!rateGuard.ok) return c.json(rateGuard.body, 422);
  }
  let methodChanged = false;
  if (body.allocationMethod !== undefined) {
    updates.allocation_method = normalizeAllocationMethod(body.allocationMethod);
    methodChanged = true;
  }
  /* Migration 0082 — keep exchange_rate consistent with the effective currency
     (mirrors PI's PATCH). Rate explicitly sent → normalise against the effective
     currency (finite > 0, else 1); currency flipped to MYR without a rate → reset
     to 1; neither → leave untouched. */
  let rateChanged = false;
  if (body.exchangeRate !== undefined || updates.currency !== undefined) {
    let effectiveCurrency = updates.currency as string | undefined;
    if (effectiveCurrency === undefined) {
      effectiveCurrency = (before.currency as string | undefined) ?? 'MYR';
    }
    if (body.exchangeRate !== undefined) {
      updates.exchange_rate = normalizeExchangeRate(body.exchangeRate, effectiveCurrency);
      rateChanged = true;
    } else if (String(effectiveCurrency).toUpperCase() === 'MYR') {
      updates.exchange_rate = 1;
      rateChanged = true;
    }
  }
  const { data, error } = await scopeToCompanyId(sb.from('grns')
    .update(coerceEmptyDates(updates)).eq('id', id), co.companyId).select(HEADER).maybeSingle();
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);
  if (!data) return c.json(NOT_THIS_COMPANY, 404);

  {
    const auditPatch: Record<string, unknown> = {};
    for (const [camel, snake] of GRN_AUDIT_FIELDS) {
      if (updates[snake] !== undefined) auditPatch[camel] = updates[snake];
    }
    await recordEntityAudit(sb, {
      entityType: 'GRN',
      entityId: id,
      entityDocNo: (before.grn_number as string | null) ?? null,
      action: 'UPDATE',
      actor: c.get('houzsUser'),
      companyId: (before.company_id as number | null) ?? activeCompanyId(c),
      statusSnapshot: (before.status as string | null) ?? null,
      fieldChanges: diffFields(before, auditPatch, GRN_AUDIT_FIELDS),
    });
  }

  /* When the rate or the landed-cost basis moved, the lot was booked at the OLD
     figures. Re-allocate the freight (allocated_charge_sen) then recost the
     lots → consumptions → DO/SI so the landed MYR cost reflects the new rate /
     method. Best-effort; a no-op for an MYR GRN with no service lines. */
  if (rateChanged || methodChanged) {
    try {
      await reallocateGrnCharges(sb, id, activeCompanyId(c) ?? null);
      await recostFromGrn(sb, id);
    } catch (e) { /* eslint-disable-next-line no-console */ console.error('[grn-patch] re-alloc/recost failed:', id, e); }
  }
  await queueAcGrnEdit(c, sb, id);
  return c.json({ grn: data });
});

grns.post('/:id/items', async (c) => {
  const grnId = c.req.param('id');
  const addMovementErrors: string[] = [];
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return refuseWithoutWriting(c, { error: 'invalid_json' }, 400); }
  if (!it.itemCode) return refuseWithoutWriting(c, { error: 'item_code_required' }, 400);
  if (!it.materialName) return refuseWithoutWriting(c, { error: 'material_name_required' }, 400);

  const sb = c.get('supabase');
  const unknownAdd = await unknownProductCodeRefusal(sb, [{ code: it.itemCode, kind: it.materialKind }], activeCompanyId(c));
  if (unknownAdd) return refuseWithoutWriting(c, unknownAdd, 409);
  const addLineGroupOf = await skuCategoryResolver(sb, [{ materialKind: 'mfg_product', itemCode: it.itemCode }], activeCompanyId(c) ?? null);
  const user = c.get('user');
  /* company-scope: PROVE THE PARENT GRN FIRST — the gate PATCH /:id opens with.
     A STAMP IS NOT A PREDICATE: the insert below stamps activeCompanyId(c),
     which says who was typing, not whose GRN was loaded. Every read here keys on
     `grnId` alone and the client is service-role (RLS bypassed, mig 0061), so
     another company's GRN id was accepted — their receipt carrying our stamp,
     their header re-totalled, their inventory IN and their PO's received_qty.
     Refused BEFORE the child-lock and status probes, so an out-of-company id
     cannot be used to ask whether that GRN exists. */
  const co = requireActiveCompanyId(c);
  if (!co.ok) return refuseWithoutWriting(c, co.refusal, 409);
  const { data: grnOwn, error: grnOwnErr } = await scopeToCompanyId(
    sb.from('grns').select('id').eq('id', grnId), co.companyId,
  ).maybeSingle();
  if (grnOwnErr) return refuseWithoutWriting(c, { error: 'lookup_failed', reason: grnOwnErr.message }, 500);
  if (!grnOwn) return refuseWithoutWriting(c, NOT_THIS_COMPANY, 404);

  const childLock = await grnHasDownstream(sb, grnId);
  if (childLock) return refuseWithoutWriting(c, childLock, 409);
  /* Audit 2026-06-10 #10 — line CRUD on a CANCELLED/CLOSED GRN was a silent
     stock door (an added line's IN never reverses again). Mirror prLineLock. */
  const { data: grnGate } = await sb.from('grns').select('status, migrated_no_stock').eq('id', grnId).maybeSingle();
  const grnGateStatus = ((grnGate as { status?: string } | null)?.status ?? '').toUpperCase();
  const siteFlag = await readGrnSiteFlag(sb, grnId);
  if (siteFlag === 'unknown') return refuseWithoutWriting(c, SITE_FLAG_UNREADABLE, 503);
  const migratedNoStock = !grnBooksStock(siteFlag, isMigratedNoStock(grnGate as { migrated_no_stock?: boolean | null } | null));
  if (grnGateStatus === 'CANCELLED' || grnGateStatus === 'CLOSED') {
    return refuseWithoutWriting(c, { error: 'grn_locked',
      message: `This GRN is ${grnGateStatus} — its lines can no longer be changed.` }, 409);
  }

  /* Non-finite guard — the clamp below cannot catch NaN (Math.max(0, NaN) is
     NaN). On a GRN this is worse than a bad total: qty_received also drives the
     over-receipt headroom check and the inventory movement, so a NaN qty writes
     a NaN into stock. */
  {
    const { data: grnPo } = await sb.from('grns').select('purchase_order_id').eq('id', grnId).maybeSingle();
    const unlinked = await findUnlinkedPoLines(
      sb,
      (grnPo as { purchase_order_id?: string | null } | null)?.purchase_order_id ?? null,
      null,
      [{
        lineRef: 'add',
        itemCode: String(it.itemCode ?? ''),
        qty: Number(it.qtyAccepted ?? it.qtyReceived ?? it.qty ?? 0),
        soItemId: (it.purchaseOrderItemId as string | undefined) ?? null,
      }],
    );
    const bad = unlinkedScanRefusal(unlinked, unlinkedPoLinesResponse);
    if (bad) return refuseWithoutWriting(c, bad, 409);
  }

  const parsedAdd = parseLineNumbers({
    qty: { value: it.qty, fallback: 1 },
    unitPriceSen: { value: it.unitPriceSen },
    discountSen: { value: it.discountSen },
  });
  if (!parsedAdd.ok) return refuseWithoutWriting(c, invalidLineNumberBody(parsedAdd.invalid), 400);
  const { qty: qtyReceived, unitPriceSen, discountSen } = parsedAdd.nums as {
    qty: number; unitPriceSen: number; discountSen: number;
  };
  const lineTotal = Math.max(0, (qtyReceived * unitPriceSen) - discountSen);

  const addLinePoItemId = (it.purchaseOrderItemId as string) ?? null;
  if (addLinePoItemId) {
    const xl = await assertSourceLinesInCompany(sb, c, 'purchase_order_items', [addLinePoItemId], { lines: [it], linkField: 'purchaseOrderItemId', source: 'Purchase Order line' });
    if (!xl.ok) return refuseWithoutWriting(c, xl.body, xl.status);
    const capLock = await qtyCapRefusal(sb, {
      table: 'purchase_order_items', id: addLinePoItemId,
      capColumn: 'qty', drawnColumns: ['received_qty'],
      requested: qtyReceived, what: 'PO line',
    });
    if (capLock) return refuseWithoutWriting(c, { ...capLock, poItemId: addLinePoItemId }, 409);
  }

  const pf = await assertAuditWritable(sb, { entityType: 'GRN', entityId: grnId, action: 'UPDATE', companyId: activeCompanyId(c) });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  const row: Record<string, unknown> = {
    grn_id: grnId,
    purchase_order_item_id: (it.purchaseOrderItemId as string) ?? null,
    material_kind: (it.materialKind as string) ?? 'mfg_product',
    item_code: it.itemCode,
    material_name: it.materialName,
    supplier_sku: (it.supplierSku as string) ?? null,
    qty_received: qtyReceived,
    qty_accepted: qtyReceived,
    qty_rejected: 0,
    unit_price_sen: unitPriceSen,
    discount_sen: discountSen,
    line_total_sen: lineTotal,
    unit_cost_sen: Number(it.unitCostSen ?? 0),
    notes: (it.notes as string) ?? null,
    gap_inches: (it.gapInches as number) ?? null,
    divan_height_inches: (it.divanHeightInches as number) ?? null,
    divan_price_sen: Number(it.divanPriceSen ?? 0),
    leg_height_inches: (it.legHeightInches as number) ?? null,
    leg_price_sen: Number(it.legPriceSen ?? 0),
    custom_specials: (it.customSpecials as unknown) ?? null,
    line_suffix: (it.lineSuffix as string) ?? null,
    special_order_price_sen: Number(it.specialOrderPriceSen ?? 0),
    variants: (it.variants as unknown) ?? null,
    description: (it.description as string) ?? null,
    ...lineIdentityFields(addLineGroupOf, it, buildVariantSummary),
    uom: (it.uom as string) ?? 'UNIT',
    delivery_date: dateOrNull(it.deliveryDate),
    ...zeroCostAckColumns(it, user.id),
  };
  const { data, error } = await sb.from('grn_items').insert({ ...row, company_id: co.companyId }).select(ITEM).single();
  if (isPoLineOverReceived(error)) return c.json({ error: 'qty_exceeds_remaining', poItemId: addLinePoItemId, requested: qtyReceived, reason: error?.message }, 409);
  if (error) return c.json({ error: 'insert_failed', reason: error.message }, 500);

  if (addLinePoItemId) {
    const inserted = data as unknown as { id: string } | null;
    const { data: poItem } = await sb.from('purchase_order_items')
      .select('qty').eq('id', addLinePoItemId).maybeSingle();
    if (poItem) {
      const cap = (poItem as { qty: number }).qty ?? 0;
      const { data: sib } = await sb.from('grn_items')
        .select('qty_accepted, grn_id').eq('purchase_order_item_id', addLinePoItemId);
      const sibRows = (sib ?? []) as Array<{ qty_accepted: number; grn_id: string }>;
      const grnIds = [...new Set(sibRows.map((r) => r.grn_id))];
      const cancelled = new Set<string>();
      if (grnIds.length > 0) {
        const { data: gs } = await sb.from('grns').select('id, status').in('id', grnIds);
        for (const g of (gs ?? []) as Array<{ id: string; status: string }>) {
          if (g.status === 'CANCELLED') cancelled.add(g.id);
        }
      }
      const liveAccepted = sibRows
        .filter((r) => !cancelled.has(r.grn_id))
        .reduce((s, r) => s + Number(r.qty_accepted ?? 0), 0);
      if (liveAccepted > cap && inserted?.id) {
        await sb.from('grn_items').delete().eq('id', inserted.id);
        return c.json({ error: 'qty_exceeds_remaining', poItemId: addLinePoItemId, requested: qtyReceived, remaining: cap - (liveAccepted - qtyReceived) }, 409);
      }
    }
  }

  await recomputeGrnTotals(sb, grnId);

  {
    const added = (data ?? {}) as unknown as Record<string, unknown>;
    const meta = await loadGrnAuditMeta(sb, grnId);
    await recordEntityAudit(sb, {
      entityType: 'GRN',
      entityId: grnId,
      entityDocNo: meta.docNo,
      action: 'UPDATE',
      actor: c.get('houzsUser'),
      companyId: meta.companyId ?? activeCompanyId(c),
      statusSnapshot: meta.status,
      note: `Line added: ${String(it.itemCode ?? '')}`,
      fieldChanges: compactChanges(
        GRN_LINE_AUDIT_FIELDS.map(([camel, snake]) => fieldChange(camel, null, added[snake] ?? null)),
      ),
    });
  }

  /* LEAK GUARD: a DRAFT GRN commits NOTHING on line-add — no inventory IN, no PO
     received-rollup. The row's qty stays correct; the full IN + PO rollup happen
     once at confirm (postGrnAndRollup re-reads all live lines). Skip the
     per-line rollup/movement below for a draft. */
  const addedPoiId = (it.purchaseOrderItemId as string) ?? null;
  if (grnGateStatus !== 'DRAFT') {
  // A line added to a POSTED GRN must roll up exactly like one created at post
  // time, otherwise its PO line stays "outstanding" (re-appears in the convert
  // picker) and its stock never enters inventory — yet DELETE still writes an
  // OUT to reverse it, driving inventory negative. Mirror postGrnAndRollup for
  // this one line so add/edit/delete all converge. Best-effort throughout.
  try { await recomputePoReceived(sb, [addedPoiId]); } catch { /* best-effort */ }
  if (qtyReceived > 0 && !migratedNoStock && !(await catalogServiceCodes(sb, activeCompanyId(c), [String(it.itemCode)])).has(String(it.itemCode))) {
    try {
      const { data: grnHeader } = await sb.from('grns')
        .select('grn_number, warehouse_id, exchange_rate').eq('id', grnId).maybeSingle();
      const warehouseId = (grnHeader as { warehouse_id: string | null } | null)?.warehouse_id
        ?? (await defaultWarehouseId(sb, activeCompanyId(c)));
      const addLineRate = (grnHeader as { exchange_rate?: string | number | null } | null)?.exchange_rate ?? 1;
      if (warehouseId) {
        const addedPoItemId = (it.purchaseOrderItemId as string) ?? null;
        const batchByItem = await resolvePoBatchByItem(sb, [addedPoItemId]);
        const wrote = await writeMovements(sb, [{
          movement_type: 'IN' as const,
          warehouse_id: warehouseId,
          item_code: String(it.itemCode),
          variant_key: computeVariantKey((it.itemGroup as string) ?? null, (it.variants as VariantAttrs | null) ?? null),
          product_name: String(it.materialName),
          qty: qtyReceived,
          unit_cost_sen: toMyrSen(unitPriceSen, addLineRate),
          source_doc_type: 'GRN' as const,
          source_doc_id: grnId,
          source_doc_no: (grnHeader as { grn_number: string } | null)?.grn_number ?? grnId,
          batch_no: addedPoItemId ? (batchByItem.get(addedPoItemId) ?? null) : null,
          performed_by: user.id,
          notes: 'GRN line added — receipt',
        }], activeCompanyId(c));
        if (!wrote.ok) addMovementErrors.push(`IN ${String(it.itemCode)}: ${wrote.reason ?? 'unknown'}`);
        await reconcileUncostedAfterIn(sb, [{
          movement_type: 'IN',
          warehouse_id: warehouseId,
          item_code: String(it.itemCode),
          variant_key: computeVariantKey((it.itemGroup as string) ?? null, (it.variants as VariantAttrs | null) ?? null),
          qty: qtyReceived,
        }], user.id);
        try {
          const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
          await queueAllocationRecompute(sb, 'post-grn-line-add');
        } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-grn-line-add failed:', e); }
      }
    } catch (e) { addMovementErrors.push(`stock IN threw: ${e instanceof Error ? e.message : String(e)}`); }
  }
  }
  await queueAcGrnEdit(c, sb, grnId, [], ((data as { id?: unknown } | null)?.id ? [String((data as { id?: unknown }).id)] : []));
  return c.json({ item: data, movementErrors: addMovementErrors.length ? addMovementErrors : undefined }, 201);
});

grns.patch('/:id/items/:itemId', async (c) => {
  const grnId = c.req.param('id'); const itemId = c.req.param('itemId');
  const editMovementErrors: string[] = [];
  // company-scope: prove the parent GRN. Editing a line re-costs it and rolls
  // the PO's received_qty back up — both are writes on the other company's data
  // if the parent is not ours.
  {
    const { data: own, error: ownErr } = await scopeToCompany(
      c.get('supabase').from('grns').select('id').eq('id', grnId), c,
    ).maybeSingle();
    if (ownErr) return refuseWithoutWriting(c, { error: 'lookup_failed', reason: ownErr.message }, 500);
    if (!own) return refuseWithoutWriting(c, { error: 'not_found' }, 404);
  }
  let it: Record<string, unknown>;
  try { it = (await c.req.json()) as Record<string, unknown>; } catch { return refuseWithoutWriting(c, { error: 'invalid_json' }, 400); }
  const sb = c.get('supabase');
  const user = c.get('user');

  const co = requireActiveCompanyId(c);
  if (!co.ok) return refuseWithoutWriting(c, co.refusal, 409);

  const childLock = await grnHasDownstream(sb, grnId);
  if (childLock) return refuseWithoutWriting(c, childLock, 409);
  /* Audit 2026-06-10 #10 — line CRUD on a CANCELLED/CLOSED GRN was a silent
     stock door (an added line's IN never reverses again). Mirror prLineLock. */
  const { data: grnGate } = await scopeToCompanyId(sb.from('grns').select('status, purchase_order_id, migrated_no_stock').eq('id', grnId), co.companyId).maybeSingle();
  if (!grnGate) return refuseWithoutWriting(c, NOT_THIS_COMPANY, 404);
  const grnGateStatus = ((grnGate as { status?: string } | null)?.status ?? '').toUpperCase();
  const siteFlag = await readGrnSiteFlag(sb, grnId);
  if (siteFlag === 'unknown') return refuseWithoutWriting(c, SITE_FLAG_UNREADABLE, 503);
  const migratedNoStock = !grnBooksStock(siteFlag, isMigratedNoStock(grnGate as { migrated_no_stock?: boolean | null } | null));
  if (grnGateStatus === 'CANCELLED' || grnGateStatus === 'CLOSED') {
    return refuseWithoutWriting(c, { error: 'grn_locked',
      message: `This GRN is ${grnGateStatus} — its lines can no longer be changed.` }, 409);
  }

  const { data: prevRow } = await sb.from('grn_items')
    .select(GRN_LINE_AUDIT_SELECT + ', variants, purchase_order_item_id, version')
    .eq('id', itemId).maybeSingle();
  if (!prevRow) return refuseWithoutWriting(c, { error: 'not_found' }, 404);
  const prev = prevRow as unknown as Record<string, unknown>;

  const prevAccepted = (prev as { qty_accepted: number }).qty_accepted ?? 0;
  const parsedQty = parseLineNumbers({
    qty: { value: it.qty !== undefined ? it.qty : (prev as { qty_received: number }).qty_received },
  });
  if (!parsedQty.ok) return refuseWithoutWriting(c, invalidLineNumberBody(parsedQty.invalid), 400);
  const qtyReceived = parsedQty.nums.qty as number;

  {
    const poItemId = (prev as { purchase_order_item_id: string | null }).purchase_order_item_id;
    const prevQty = (prev as { qty_received: number }).qty_received ?? 0;
    if (poItemId && qtyReceived > prevQty) {
      const capLock = await qtyCapRefusal(sb, {
        table: 'purchase_order_items', id: poItemId,
        capColumn: 'qty', drawnColumns: ['received_qty'],
        requested: qtyReceived, ownPriorDraw: prevQty, what: 'PO line',
      });
      if (capLock) return refuseWithoutWriting(c, { ...capLock, poItemId }, 409);
    }
  }

  const repoint = await unlinkedEditRefusal(sb, 'grn', {
    parentId: (grnGate as { purchase_order_id?: string | null } | null)?.purchase_order_id ?? null,
    storedLink: (prev as { purchase_order_item_id: string | null }).purchase_order_item_id,
    storedCode: (prev as { item_code: string | null }).item_code,
    patchCode: it.itemCode,
  });
  if (repoint) return refuseWithoutWriting(c, repoint, 409);
  if (it.itemCode !== undefined && String(it.itemCode ?? '') !== String((prev as { item_code?: string | null }).item_code ?? '')) {
    const unknownEdit = await unknownProductCodeRefusal(sb, [{ code: it.itemCode, kind: it.materialKind ?? (prev as { material_kind?: string }).material_kind }], activeCompanyId(c));
    if (unknownEdit) return refuseWithoutWriting(c, unknownEdit, 409);
  }
  const grnLockChanges = grnInheritedFieldChanges(prev as GrnLinePrev, it as GrnLinePatch, buildVariantSummary);
  if (grnLockChanges.length > 0) return refuseWithoutWriting(c, grnInheritedLockedRefusal(grnLockChanges), 409);
  const unit = it.unitPriceSen !== undefined ? Number(it.unitPriceSen) : (prev as { unit_price_sen: number }).unit_price_sen;
  const discount = it.discountSen !== undefined ? Number(it.discountSen) : ((prev as { discount_sen: number }).discount_sen ?? 0);
  const lineTotal = Math.max(0, (qtyReceived * unit) - discount);

  const updates: Record<string, unknown> = {
    qty_received: qtyReceived,
    qty_accepted: qtyReceived,
    unit_price_sen: unit,
    discount_sen: discount,
    line_total_sen: lineTotal,
  };
  for (const [from, to] of [
    ['itemCode', 'item_code'], ['materialName', 'material_name'],
    ['supplierSku', 'supplier_sku'], ['itemGroup', 'item_group'],
    ['description', 'description'], ['uom', 'uom'],
    ['unitCostSen', 'unit_cost_sen'], ['notes', 'notes'],
    ['gapInches', 'gap_inches'], ['divanHeightInches', 'divan_height_inches'],
    ['divanPriceSen', 'divan_price_sen'], ['legHeightInches', 'leg_height_inches'],
    ['legPriceSen', 'leg_price_sen'], ['customSpecials', 'custom_specials'],
    ['lineSuffix', 'line_suffix'], ['specialOrderPriceSen', 'special_order_price_sen'],
    ['variants', 'variants'], ['deliveryDate', 'delivery_date'],
  ] as const) {
    if (it[from] !== undefined) updates[to] = it[from];
  }
  /* migration 0280 — the zero-cost gate's escape hatch, and the ONLY route by
     which an operator clears the 409 without inventing a price. Deliberately
     NOT in the from->to loop above: the tick also stamps who and when, and the
     three columns must move together or the audit trail lies. */
  Object.assign(updates, zeroCostAckColumns(it, user.id));

  {
    const effGroup = (it.itemGroup ?? (prev as { item_group?: string }).item_group) as string | null | undefined;
    const effVariants = (it.variants ?? (prev as { variants?: unknown }).variants) as Record<string, unknown> | null | undefined;
    updates['description2'] = buildVariantSummary(String(effGroup ?? ''), effVariants ?? null) || null;
  }

  /* Bug #7 — emit the inventory delta for a posted GRN line qty edit. Before
     this, editing qty changed only the row + header money, NOT stock, leaving
     ghost stock (receive 10 → edit to 4 → on-hand still 10 → a later cancel
     reverses only 4 → +6 ghost). qty_accepted is the inventory-relevant qty and
     moves in lockstep with qty_received here, so the delta is newAccepted −
     prevAccepted. Variant-aware (bug C), cost follows the line's unit price.

     When item_group / variants ALSO change, the stock bucket changes too, so a
     plain delta would mis-bucket: reverse the FULL old bucket + re-add the FULL
     new bucket. When only qty changes, emit a single IN (delta>0) / OUT (delta<0).

     We GUARD then WRITE: any OUT we'd write (qty reduction, or the old-bucket
     reversal on a variant change) must not drive on-hand negative — that means
     the stock was already consumed downstream (bug #2). Guard runs BEFORE the
     row UPDATE so a block leaves the row untouched (no undo needed). */
  const newAccepted = updates.qty_accepted as number;
  const oldGroup = (prev as { item_group?: string | null }).item_group ?? null;
  const oldVariants = (prev as { variants?: VariantAttrs | null }).variants ?? null;
  const effGroup = (updates.item_group !== undefined ? (updates.item_group as string | null) : oldGroup);
  const effVariants = (updates.variants !== undefined ? (updates.variants as VariantAttrs | null) : oldVariants);
  const oldKey = computeVariantKey(oldGroup, oldVariants);
  const newKey = computeVariantKey(effGroup, effVariants);
  const matCode = (updates.item_code as string | undefined) ?? (prev as { item_code: string }).item_code;
  const matName = (updates.material_name as string | undefined) ?? (prev as { material_name: string | null }).material_name;
  const bucketChanged = oldKey !== newKey;
  const qtyChanged = newAccepted !== prevAccepted;
  /* LEAK GUARD: a DRAFT GRN has no committed stock, so editing a line writes NO
     inventory delta (and runs no on-hand guard) — the row + header money update,
     and the full IN is written once at confirm. inventoryChange stays false for
     a draft so the movement block + grnReverseWouldGoNegative guard are skipped. */
  const isDraftGrn = grnGateStatus === 'DRAFT';
  const prevCode = (prev as { item_code: string }).item_code;
  const editService = await catalogServiceCodes(sb, activeCompanyId(c), [prevCode, matCode]);
  const inventoryChange = !isDraftGrn && !migratedNoStock && !editService.has(prevCode) && !editService.has(matCode)
    && (qtyChanged || bucketChanged) && (prevAccepted > 0 || newAccepted > 0);

  let editWarehouseId: string | null = null;
  let editGrnNo = grnId;
  let editRate: string | number | null = 1;
  if (inventoryChange) {
    const { data: grnHead } = await sb.from('grns').select('grn_number, warehouse_id, exchange_rate').eq('id', grnId).maybeSingle();
    editWarehouseId = (grnHead as { warehouse_id: string | null } | null)?.warehouse_id
      ?? (await defaultWarehouseId(sb, activeCompanyId(c)));
    editGrnNo = (grnHead as { grn_number: string } | null)?.grn_number ?? grnId;
    editRate = (grnHead as { exchange_rate?: string | number | null } | null)?.exchange_rate ?? 1;

    if (editWarehouseId) {
      const guardLines: Array<{ qty_accepted: number; item_code: string; item_group?: string | null; variants?: VariantAttrs | null }> = [];
      if (bucketChanged) {
        if (prevAccepted > 0) guardLines.push({ qty_accepted: prevAccepted, item_code: matCode, item_group: oldGroup, variants: oldVariants });
      } else if (newAccepted < prevAccepted) {
        guardLines.push({ qty_accepted: prevAccepted - newAccepted, item_code: matCode, item_group: effGroup, variants: effVariants });
      }
      const consumedLock = await grnReverseWouldGoNegative(sb, editWarehouseId, guardLines, grnId);
      if (consumedLock) return refuseWithoutWriting(c, consumedLock, 409);
    }
  }

  const pf = await assertAuditWritable(sb, { entityType: 'GRN', entityId: grnId, action: 'UPDATE', companyId: activeCompanyId(c) });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  const storedVersion = (prev as { version?: number | null }).version;
  if (storedVersion != null) updates.version = Number(storedVersion) + 1;
  let lineWrite = sb.from('grn_items').update(coerceEmptyDates(updates)).eq('id', itemId).eq('qty_accepted', prevAccepted);
  if (storedVersion != null) lineWrite = lineWrite.eq('version', Number(storedVersion));
  const { data: claimedLine, error } = await scopeToCompanyId(lineWrite, co.companyId).select('id');
  if (!error && ((claimedLine as unknown[] | null) ?? []).length === 0) {
    return refuseWithoutWriting(c, { error: 'line_changed', message: 'Someone else changed this line while you were editing it. Reload to see their change, then edit again.' }, 409);
  }
  if (isPoLineOverReceived(error)) return c.json({ error: 'qty_exceeds_remaining', poItemId: (prev as { purchase_order_item_id: string | null }).purchase_order_item_id, requested: qtyReceived, reason: error?.message }, 409);
  if (error) return c.json({ error: 'update_failed', reason: error.message }, 500);

  /* Diff `updates` — the EFFECTIVE values written — against the stored row.
     qty / price / discount / line total are recomputed above from the body OR
     the prior row, so the body alone would not say what changed. The camel names
     are the ones AUDIT_FINANCE_FIELDS gates (unitCostSen), so a non-finance
     reader of the history is stripped exactly as on the detail. */
  {
    const auditPatch: Record<string, unknown> = {};
    for (const [camel, snake] of GRN_LINE_AUDIT_FIELDS) {
      if (updates[snake] !== undefined) auditPatch[camel] = updates[snake];
    }
    const lineChanges = diffFields(prev as unknown as Record<string, unknown>, auditPatch, GRN_LINE_AUDIT_FIELDS);
    if (lineChanges.length > 0) {
      const meta = await loadGrnAuditMeta(sb, grnId);
      await recordEntityAudit(sb, {
        entityType: 'GRN',
        entityId: grnId,
        entityDocNo: meta.docNo,
        action: 'UPDATE',
        actor: c.get('houzsUser'),
        companyId: meta.companyId ?? activeCompanyId(c),
        statusSnapshot: meta.status,
        note: `Line edited: ${String((prev as unknown as { item_code?: string | null }).item_code ?? itemId)}`,
        fieldChanges: lineChanges,
      });
    }
  }

  if (inventoryChange && editWarehouseId) {
    const warehouseId = editWarehouseId;
    const editPoItemId = (prev as { purchase_order_item_id: string | null }).purchase_order_item_id;
    const editBatch = editPoItemId
      ? ((await resolvePoBatchByItem(sb, [editPoItemId])).get(editPoItemId) ?? null)
      : null;
    const batchTag = editBatch ? { batch_no: editBatch } : {};
    const movements: Array<Parameters<typeof writeMovements>[1][number]> = [];
    if (bucketChanged) {
      if (prevAccepted > 0) movements.push({
        movement_type: 'OUT', warehouse_id: warehouseId, item_code: matCode,
        variant_key: oldKey, product_name: matName, qty: prevAccepted,
        source_doc_type: 'GRN', source_doc_id: grnId, source_doc_no: editGrnNo,
        performed_by: user.id, notes: 'GRN line edited — variant changed, reversing old bucket', ...batchTag,
      });
      if (newAccepted > 0) movements.push({
        movement_type: 'IN', warehouse_id: warehouseId, item_code: matCode,
        variant_key: newKey, product_name: matName, qty: newAccepted, unit_cost_sen: toMyrSen(unit, editRate),
        source_doc_type: 'GRN', source_doc_id: grnId, source_doc_no: editGrnNo,
        performed_by: user.id, notes: 'GRN line edited — variant changed, re-adding new bucket', ...batchTag,
      });
    } else {
      const delta = newAccepted - prevAccepted;
      if (delta > 0) movements.push({
        movement_type: 'IN', warehouse_id: warehouseId, item_code: matCode,
        variant_key: newKey, product_name: matName, qty: delta, unit_cost_sen: toMyrSen(unit, editRate),
        source_doc_type: 'GRN', source_doc_id: grnId, source_doc_no: editGrnNo,
        performed_by: user.id, notes: 'GRN line qty edited — receiving delta', ...batchTag,
      });
      else if (delta < 0) movements.push({
        movement_type: 'OUT', warehouse_id: warehouseId, item_code: matCode,
        variant_key: newKey, product_name: matName, qty: -delta,
        source_doc_type: 'GRN', source_doc_id: grnId, source_doc_no: editGrnNo,
        performed_by: user.id, notes: 'GRN line qty edited — reversing delta', ...batchTag,
      });
    }
    if (movements.length > 0) {
      try {
        const wrote = await writeMovements(sb, movements, activeCompanyId(c));
        if (!wrote.ok) editMovementErrors.push(`stock ${wrote.reason ?? 'unknown'}`);
        await reconcileUncostedAfterIn(sb, movements, user.id);
        try {
          const { queueAllocationRecompute } = await import('../lib/stock-allocation-job');
          await queueAllocationRecompute(sb, 'post-grn-line-edit');
        } catch (e) { /* eslint-disable-next-line no-console */ console.error('[so-allocation] post-grn-line-edit failed:', e); }
      } catch (e) { editMovementErrors.push(`stock write threw: ${e instanceof Error ? e.message : String(e)}`); }
    }
  }

  await recomputeGrnTotals(sb, grnId);
  if (!isDraftGrn) {
    try { await recomputePoReceived(sb, [(prev as { purchase_order_item_id: string | null }).purchase_order_item_id]); } catch { /* best-effort */ }
    // Costing B — when the GR price (or its variant bucket) was corrected and no PI
    // has superseded it yet, re-cost this GRN's lots → consumptions → movements →
    // DO → SI so a shipped order's margin reflects the fix in real time.
    const prevUnit = (prev as { unit_price_sen: number | null }).unit_price_sen ?? 0;
    const priceChanged = Number(unit) !== Number(prevUnit);
    if (priceChanged || bucketChanged) await recostFromGrn(sb, grnId);
  }
  await queueAcGrnEdit(c, sb, grnId);
  return c.json({ ok: true, movementErrors: editMovementErrors.length ? editMovementErrors : undefined });
});

grns.delete('/:id/items/:itemId', async (c) => runScmPgCommand(c, async (
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the pg command client is a PostgREST-shaped shim, not a SupabaseClient; typing it honestly needs schema.pg.ts to cover the SCM tables (drizzle-kit pull), the upstream fix ci.yml's lint job names. Same shape as mfg-sales-orders' command handlers.
  sb: any,
) => {
  const grnId = c.req.param('id'); const itemId = c.req.param('itemId');
  const user = c.get('user');
  // company-scope: prove the parent GRN — same reasoning as the line PATCH.
  {
    const { data: own, error: ownErr } = await scopeToCompany(
      sb.from('grns').select('id').eq('id', grnId), c,
    ).maybeSingle();
    if (ownErr) return refuseWithoutWriting(c, { error: 'lookup_failed', reason: ownErr.message }, 500);
    if (!own) return refuseWithoutWriting(c, { error: 'not_found' }, 404);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return refuseWithoutWriting(c, co.refusal, 409);

  const childLock = await grnHasDownstream(sb, grnId);
  if (childLock) return refuseWithoutWriting(c, childLock, 409);
  /* Audit 2026-06-10 #10 — line CRUD on a CANCELLED/CLOSED GRN was a silent
     stock door (an added line's IN never reverses again). Mirror prLineLock. */
  const { data: grnGate } = await scopeToCompanyId(sb.from('grns').select('status, migrated_no_stock').eq('id', grnId), co.companyId).maybeSingle();
  if (!grnGate) return refuseWithoutWriting(c, NOT_THIS_COMPANY, 404);
  const grnGateStatus = ((grnGate as { status?: string } | null)?.status ?? '').toUpperCase();
  const siteFlag = await readGrnSiteFlag(sb, grnId);
  if (siteFlag === 'unknown') return refuseWithoutWriting(c, SITE_FLAG_UNREADABLE, 503);
  const migratedNoStock = !grnBooksStock(siteFlag, isMigratedNoStock(grnGate as { migrated_no_stock?: boolean | null } | null));
  if (grnGateStatus === 'CANCELLED' || grnGateStatus === 'CLOSED') {
    return refuseWithoutWriting(c, { error: 'grn_locked',
      message: `This GRN is ${grnGateStatus} — its lines can no longer be changed.` }, 409);
  }

  const { data: lineRow } = await sb.from('grn_items')
    .select(GRN_LINE_AUDIT_SELECT + ', purchase_order_item_id, variants')
    .eq('id', itemId).maybeSingle();
  const line = (lineRow ?? null) as unknown as Record<string, unknown> | null;

  const isDraftGrn = grnGateStatus === 'DRAFT';
  const lineCode = (line as { item_code?: string } | null)?.item_code ?? '';
  const noCommittedStock = isDraftGrn || migratedNoStock
    || (lineCode !== '' && (await catalogServiceCodes(sb, activeCompanyId(c), [lineCode])).has(lineCode));
  // Bug #2 — deleting a posted GRN line writes an OUT to reverse its receipt.
  // If that line's received stock was already consumed downstream the OUT would
  // drive on-hand negative + corrupt COGS, so block it. Resolve the GRN's
  // warehouse the same way the reversal below does.
  if (line && !noCommittedStock) {
    const lg = line as {
      qty_accepted: number; item_code: string;
      item_group?: string | null; variants?: VariantAttrs | null;
    };
    if ((lg.qty_accepted ?? 0) > 0) {
      const { data: grnHead } = await sb.from('grns').select('warehouse_id').eq('id', grnId).maybeSingle();
      const warehouseId = (grnHead as { warehouse_id: string | null } | null)?.warehouse_id
        ?? (await defaultWarehouseId(sb, activeCompanyId(c)));
      const consumedLock = await grnReverseWouldGoNegative(sb, warehouseId, [lg], grnId);
      if (consumedLock) return refuseWithoutWriting(c, consumedLock, 409);
    }
  }

  const pf = await assertAuditWritable(sb, { entityType: 'GRN', entityId: grnId, action: 'UPDATE', companyId: activeCompanyId(c) });
  if (!pf.ok) return refuseWithoutWriting(c, auditUnavailableBody(), 409);

  const retire = await retiredLineOf(sb, 'grn_items', itemId);

  const { error } = await scopeToCompanyId(sb.from('grn_items').delete().eq('id', itemId), co.companyId);
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);

  {
    const doomed = (line ?? {}) as unknown as Record<string, unknown>;
    const meta = await loadGrnAuditMeta(sb, grnId);
    await recordEntityAudit(sb, {
      entityType: 'GRN',
      entityId: grnId,
      entityDocNo: meta.docNo,
      action: 'UPDATE',
      actor: c.get('houzsUser'),
      companyId: meta.companyId ?? activeCompanyId(c),
      statusSnapshot: meta.status,
      note: `Line removed: ${String(doomed.item_code ?? itemId)}`,
      fieldChanges: compactChanges(
        GRN_LINE_AUDIT_FIELDS.map(([camel, snake]) => fieldChange(camel, doomed[snake] ?? null, null)),
      ),
    });
  }

  if (line && !isDraftGrn) {
    const l = line as {
      qty_accepted: number; purchase_order_item_id: string | null;
      item_code: string; material_name: string | null; unit_price_sen: number | null;
      item_group?: string | null; variants?: VariantAttrs | null;
    };
    try { await recomputePoReceived(sb, [l.purchase_order_item_id]); } catch { /* best-effort */ }

    if ((l.qty_accepted ?? 0) > 0 && !noCommittedStock) {
      let stockReversed = false;
      try {
        const { data: grnHeader } = await sb.from('grns')
          .select('grn_number, warehouse_id').eq('id', grnId).maybeSingle();
        const warehouseId = (grnHeader as { warehouse_id: string | null } | null)?.warehouse_id
          ?? (await defaultWarehouseId(sb, activeCompanyId(c)));
        if (warehouseId) {
          const variantKey = computeVariantKey(l.item_group, l.variants ?? null);
          const batchMap = await resolvePoBatchByItem(sb, [l.purchase_order_item_id]);
          const batchNo: string | null = l.purchase_order_item_id
            ? (batchMap.get(l.purchase_order_item_id) ?? null)
            : null;
          await writeMovements(sb, [{
            movement_type: 'OUT' as const,
            warehouse_id: warehouseId,
            item_code: l.item_code,
            variant_key: variantKey,
            product_name: l.material_name,
            qty: l.qty_accepted,
            ...(batchNo ? { batch_no: batchNo } : {}),
            source_doc_type: 'GRN' as const,
            source_doc_id: grnId,
            source_doc_no: (grnHeader as { grn_number: string } | null)?.grn_number ?? grnId,
            performed_by: user.id,
            notes: 'GRN line deleted — reversing receipt',
          }], activeCompanyId(c));
          stockReversed = true;
        }
      } catch { /* best-effort */ }
      if (stockReversed) await scheduleStockAllocationAfterCommand(c, sb, `grn-line-delete:${grnId}`);
    }
  }

  await recomputeGrnTotals(sb, grnId);
  await queueAcGrnEdit(c, sb, grnId, retire);
  return c.body(null, 204);
}));
