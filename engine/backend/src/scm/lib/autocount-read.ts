import type { SupabaseClient } from '@supabase/supabase-js';
import { poTransferShape, type PoTransferShape } from '../shared/po-transfer-shape';
import { soOutstandingSen } from '../shared/so-outstanding';
import { bookSpellingOrOwn, type ErpLine } from '../../services/autocount-writeback';
import { LOCATION_MAP } from '../../services/autocount-master-maps';
import { inAcLineOrder } from './ac-line-order';

type Sb = SupabaseClient<any, any, any>;

/**
 * A read that FAILED, as opposed to a read that found nothing.
 *
 * The distinction is the whole point. PostgREST answers a bad column with an
 * error and a null body; `data ?? []` then turns a failure into "this document
 * has no lines", and the write-back composes a header with an empty Details
 * array — an order pushed into a live account book with nothing on it. Every
 * read therefore throws this instead of defaulting.
 */
export class AcReadError extends Error {}

export async function readOrThrow<T>(
  what: string,
  q: PromiseLike<{ data: T; error: { code?: string; message?: string } | null }>,
): Promise<T> {
  const { data, error } = await q;
  if (error) throw new AcReadError(`${what}: ${error.code ?? ''} ${error.message ?? ''}`.trim());
  return data;
}

/**
 * What the sales order still owes, in sen — AutoCount's `UDF_BALANCE`.
 *
 * THE ERP HOLDS THIS IN THREE PLACES AND THE OBVIOUS ONE IS WRONG. The rule is
 * `scm/shared/so-outstanding.ts`, lifted out of `GET /mfg-sales-orders/:docNo`
 * so the account book and the SO detail page cannot compute different numbers;
 * this is only the READ, the same division `withLocations` and
 * `readSalespersonName` draw for the warehouse and the salesperson.
 *
 * WHY THE BOOK'S FIELD AND THE ERP'S NUMBER ARE THE SAME QUANTITY, rather than
 * two things that happen to look alike: the cutover turned one INTO the other.
 * `import-ac-outstanding-so.mjs:294` computed `paid = total - UDF_BALANCE` and
 * wrote that as a payments-ledger row, so `total - SUM(payments)` reproduces
 * `UDF_BALANCE` for every imported order by construction.
 *
 * A FAILED READ THROWS rather than degrading to zero, and A TOTAL THAT IS NOT
 * A POSITIVE NUMBER ANSWERS `null`. Both guard the same trap from opposite
 * sides: zero is not "unknown", it is "this customer owes nothing", and writing
 * it into a live account book declares a real debt settled. `recomputeTotals`
 * fills `total_revenue_sen` on each write, but an AutoCount-imported order has
 * only `local_total_sen` (the fallback below); a row with NEITHER is a
 * half-built order the ERP cannot speak for — the key is omitted and the book
 * keeps whatever it holds. The SO detail page reads the same absence as 0
 * because it is drawing a screen; this is writing a ledger.
 *
 * ZERO IS THE CASE THAT ACTUALLY HAPPENS, and until 2026-09-09 only NULL was
 * refused. `scm.mfg_sales_orders.total_revenue_sen` is `integer DEFAULT 0 NOT
 * NULL`, so the NULL branch cannot fire against the live schema at all, while
 * every AutoCount-imported order carries a hard 0 — the cutover importer's
 * header column list (`HCOLS` in `backend/scripts/import-ac-outstanding-so.mjs`)
 * writes `local_total_sen` and not this column. 0 is not NULL, so the guard
 * stood aside and this computed `max(0, 0 - paid) = 0`: on the owner's own
 * order — total RM 3,200.00, received RM 1,600.00 — the ERP would have told a
 * LICENSED ACCOUNT BOOK the customer owed nothing. `total_revenue_sen` was 0 on
 * 2,687 of production's 2,824 live orders when that was measured
 * (`probe-so-overpay.mjs`, run 31938735652; via docs/bugs/0723-*).
 *
 * IT NOW FALLS BACK TO `local_total_sen` — the same total the SCREEN uses
 * (`soBalanceSen` / `soDisplayTotalSen`). Until 2026-09-12 it REFUSED instead,
 * and the three reasons are kept because ONE ruling retired two of them (owner
 * 2026-09-12: AutoCount is now PUSH-ONLY — locked to hand-entry, so the ERP is
 * the only way any figure reaches the book):
 *
 *   1. WAS: refusing kept AutoCount's own `UDF_BALANCE`, the value the cutover
 *      READ. NOW that AutoCount is locked, that value is the STALE one — a
 *      balance collected in the ERP reaches the book by no other path, so
 *      keeping the old number is exactly what left 34 migrated orders
 *      (RM 101,034) reading as owing money already collected, since the delivery
 *      sheet reads the balance from the book (docs/bugs/0842,
 *      docs/migrated-so-lock-lifted-coe.md).
 *   2. RESIDUAL, not gone: the ERP's paid figure is incomplete only for the
 *      HISTORICAL window where a customer paid DIRECTLY in AutoCount (since
 *      2026-08-28) and it never reached the ERP (docs/bugs/0678). For such an
 *      order `local_total_sen - paid` OVERSTATES the debt. The answer stays
 *      clamped `max(0, ...)`, so the worst case is a too-high balance, never a
 *      false 0; the backfill that re-pushes these lists any PARTIAL balance for
 *      a human to check against the book first. Going forward AutoCount takes no
 *      payments, so the ERP figure is complete.
 *   3. A screen and a ledger were held apart on purpose; the ruling is that once
 *      the ERP is the source of truth, the ledger should say what the screen
 *      says. `soOutstandingSen` still takes `SoPaidInputs` and stays clamped for
 *      the book — this reader now feeds it the fallback total.
 *
 * WHAT IT STILL REFUSES: an order with NO total in EITHER column — both 0 / NULL
 * / negative. 0 is "unknown", not "owes nothing", and 0 into a ledger declares a
 * real debt settled. WHAT IT DOES NOT REFUSE: a SETTLED order — a real positive
 * total and a real 0 balance, which both composers send so a paid order stops
 * owing money in the book. The guard is on the TOTAL, never on the answer.
 * Pinned in `autocount-read.test.ts`.
 */
export async function readSoOutstandingSen(
  sb: Sb,
  h: Record<string, unknown>,
): Promise<number | null> {
  /* THE TOTAL, with the SAME fallback the SCREEN uses (soDisplayTotalSen in
     so-outstanding.ts): `total_revenue_sen` when recomputeTotals has run, else
     `local_total_sen` — the only total an AutoCount-imported order carries. The
     header block above says WHY the write-back may take this fallback since
     2026-09-12 (AutoCount is push-only). REFUSE only when NEITHER column has a
     positive total: 0 is "unknown", and 0 into a ledger is a false "owes
     nothing". `!(total > 0)` so NULL / NaN / negative refuse in both columns. */
  const totalRevenueSen = Number(h.total_revenue_sen);
  const total = totalRevenueSen > 0 ? totalRevenueSen : Number(h.local_total_sen);
  if (!(total > 0)) return null;
  const rows = await readOrThrow('mfg_sales_order_payments',
    sb.from('mfg_sales_order_payments')
      .select('amount_sen, is_deposit')
      .eq('so_doc_no', String(h.doc_no ?? '')));
  let ledgerPaidSen = 0;
  let depositInLedger = false;
  for (const p of (rows ?? []) as Array<{ amount_sen?: number | null; is_deposit?: boolean | null }>) {
    ledgerPaidSen += Number(p.amount_sen ?? 0);
    if (p.is_deposit) depositInLedger = true;
  }
  return soOutstandingSen({
    totalRevenueSen: total,
    headerDepositSen: Number(h.deposit_sen ?? 0),
    ledgerPaidSen,
    depositInLedger,
    invoiceReceiptsSen: 0,
  });
}

export async function withLocations(
  sb: Sb,
  rows: Record<string, unknown>[],
  lines: ErpLine[],
): Promise<ErpLine[]> {
  const ids = [...new Set(rows.map((r) => r.warehouse_id).filter((v): v is string => typeof v === 'string' && v !== ''))];
  if (!ids.length) return lines;
  const wh = await readOrThrow('warehouses',
    sb.from('warehouses').select('id, code, name').in('id', ids));
  const byId = new Map<string, string>();
  for (const w of (wh ?? []) as Array<Record<string, unknown>>) {
    const raw = (w.code as string | null) ?? (w.name as string | null);
    const code = bookSpellingOrOwn(raw, LOCATION_MAP);
    if (w.id && code) byId.set(String(w.id), code);
  }
  return lines.map((l, i) => {
    const id = rows[i]?.warehouse_id;
    const code = typeof id === 'string' ? byId.get(id) ?? null : null;
    return code ? { ...l, location: code } : l;
  });
}

export async function readWarehouseCode(sb: Sb, warehouseId: unknown): Promise<string | null> {
  const id = typeof warehouseId === 'string' ? warehouseId.trim() : '';
  if (!id) return null;
  const row = await readOrThrow('warehouses',
    sb.from('warehouses').select('id, code, name').eq('id', id).maybeSingle());
  const w = row as { code?: string | null; name?: string | null } | null;
  const code = bookSpellingOrOwn((w?.code ?? w?.name ?? null), LOCATION_MAP);
  return code || null;
}

export async function readSoPaymentRefs(
  sb: Sb,
  docNo: string,
): Promise<Array<{ account_sheet: string | null; approval_code: string | null }>> {
  const rows = await readOrThrow('mfg_sales_order_payments',
    sb.from('mfg_sales_order_payments')
      .select('account_sheet, approval_code, paid_at, id')
      .eq('so_doc_no', docNo)
      .order('paid_at', { ascending: true })
      .order('id', { ascending: true }));
  return ((rows ?? []) as Array<Record<string, unknown>>).map((r) => ({
    account_sheet: (r.account_sheet as string | null) ?? null,
    approval_code: (r.approval_code as string | null) ?? null,
  }));
}

export async function readPoTransferFacts(
  sb: Sb,
  poId: string,
): Promise<Array<{ id: string; so_item_id: string | null; allocationCount: number; sourceAcDtlKey: number | null; sourceSoDocNo: string | null; sourceSoInBook: boolean; itemCode: string | null; sourceItemCode: string | null }>> {
  /* `item_code` on BOTH sides — docs/bugs/0672 site 13. The transfer decision
     refused on cardinality and presence and never on the PRODUCT, and the
     transfer is addressed by DtlKey alone, so a purchase line naming a
     sales line for a different bed would have transferred the wrong book row.
     Both selects were already being taken; this adds one column to each. */
  /* IN THE COMPOSER'S ORDER, and that is a money rule, not tidiness. The keys
     this returns become `DtlKeys`, which composeSoToPo zips BY INDEX with the
     details enqueuePoCreate composed from `inAcLineOrder` rows, and the host
     applies each Detail's Qty and UnitPrice to the line transferred from that
     Detail's DtlKey. This read had no ORDER BY, so production handed the rows
     back in another order: HC-PO-2609-032 told the book CROWN (SS+S) x2 and
     STAR (SS) x1, each at the other's cost (probe run 34826755295). The drain's
     backfill for a `wait` row zips the same way. */
  const rows = ((await readOrThrow('purchase_order_items',
    inAcLineOrder(sb.from('purchase_order_items').select('id, so_item_id, item_code').eq('purchase_order_id', poId)))) ?? []) as Array<Record<string, unknown>>;
  if (!rows.length) return [];

  const ids = rows.map((r) => String(r.id));
  const allocs = ((await readOrThrow('purchase_order_item_allocations',
    sb.from('purchase_order_item_allocations').select('purchase_order_item_id')
      .in('purchase_order_item_id', ids))) ?? []) as Array<Record<string, unknown>>;
  const allocCount = new Map<string, number>();
  for (const a of allocs) {
    const k = String(a.purchase_order_item_id ?? '');
    allocCount.set(k, (allocCount.get(k) ?? 0) + 1);
  }

  const soItemIds = [...new Set(rows.map((r) => (r.so_item_id == null ? null : String(r.so_item_id)))
    .filter((v): v is string => v !== null))];
  const keyOf = new Map<string, number>();
  const docOf = new Map<string, string>();
  const codeOf = new Map<string, string | null>();
  const inBook = new Set<string>();
  if (soItemIds.length) {
    const soLines = ((await readOrThrow('mfg_sales_order_items',
      sb.from('mfg_sales_order_items').select('id, linked_ac_dtlkey, doc_no, item_code').in('id', soItemIds))) ?? []) as Array<Record<string, unknown>>;
    for (const l of soLines) {
      const k = Number(l.linked_ac_dtlkey);
      if (Number.isFinite(k) && k > 0) keyOf.set(String(l.id), k);
      const dn = String(l.doc_no ?? '').trim();
      if (dn) docOf.set(String(l.id), dn);
      codeOf.set(String(l.id), l.item_code == null ? null : String(l.item_code));
    }

    const soDocNos = [...new Set([...docOf.values()])];
    if (soDocNos.length) {
      const sos = ((await readOrThrow('mfg_sales_orders',
        sb.from('mfg_sales_orders').select('doc_no, linked_ac_docno').in('doc_no', soDocNos))) ?? []) as Array<Record<string, unknown>>;
      for (const so of sos) {
        const dn = String(so.doc_no ?? '').trim();
        if (dn && String(so.linked_ac_docno ?? '').trim()) inBook.add(dn);
      }
    }
  }

  return rows.map((r) => {
    const soItemId = r.so_item_id == null ? null : String(r.so_item_id);
    return {
      id: String(r.id),
      so_item_id: soItemId,
      allocationCount: allocCount.get(String(r.id)) ?? 0,
      sourceAcDtlKey: soItemId ? (keyOf.get(soItemId) ?? null) : null,
      sourceSoDocNo: soItemId ? (docOf.get(soItemId) ?? null) : null,
      sourceSoInBook: soItemId ? inBook.has(docOf.get(soItemId) ?? '') : false,
      itemCode: r.item_code == null ? null : String(r.item_code),
      sourceItemCode: soItemId ? (codeOf.get(soItemId) ?? null) : null,
    };
  });
}

export async function readPoEnqueueShape(
  sb: Sb,
  poId: string,
): Promise<{ shape: PoTransferShape }> {
  return { shape: poTransferShape(await readPoTransferFacts(sb, poId)) };
}
