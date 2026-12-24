import { inAcLineOrder } from './ac-line-order';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AcOp, ErpLine } from '../../services/autocount-writeback';
import { composeDescription2 } from '../../services/autocount-writeback';
import { bookSpellingOrOwn } from '../../services/autocount-writeback';
import { LOCATION_MAP } from '../../services/autocount-master-maps';
import { readOrThrow } from './autocount-read';
import type { AcDocRef, AcLineTable, AcLinkTable, AcOutboxPayload } from './autocount-outbox';

type Sb = SupabaseClient<any, any, any>;

export interface AcTransferQty { DtlKey: number; Qty: number }

export const soLine = (r: Record<string, unknown>): ErpLine => ({
  id: r.id == null ? null : String(r.id),
  item_code: String(r.item_code ?? r.item_code ?? ''),
  item_group: (r.item_group as string) ?? null,
  branding: (r.branding as string) ?? null,
  description: (r.description as string) ?? null,
  description2: (r.description2 as string) ?? null,
  qty: Number(r.qty ?? 0),
  unit_price_sen: Number(r.unit_price_sen ?? 0),
  variants: (r.variants as Record<string, unknown> | null) ?? null,
  linked_ac_dtlkey: (r.linked_ac_dtlkey as number | null) ?? null,
  line_no: r.line_no == null ? null : Number(r.line_no),
  delivery_date: (r.line_delivery_date as string | null) ?? (r.delivery_date as string | null) ?? null,
  cancelled: r.cancelled === true,
  location: null,
});

export interface AcDownstreamSpec {
  table: AcLinkTable;
  itemTable: AcLineTable;
  itemFk: string;
  sourceItemTable: AcLineTable;
  sourceFk: string;
  itemQtyCol: string;
  sourceQtyCol: string;
  headerCols: string;
  itemCols: string;
  docNoOf: (h: Record<string, unknown>) => string;
  line: (r: Record<string, unknown>) => ErpLine;
  facts: (h: Record<string, unknown>, ctx?: AcHeaderCtx) => Record<string, string | null>;
}

export interface AcHeaderCtx {
  locationCode?: string | null;
}

const str = (v: unknown): string | null => (v == null ? null : String(v));

/**
 * A header with every BLANK KEY REMOVED. The one rule /edit runs under.
 *
 * `AcSyncService.Edit()` is `ContainsKey`-gated and `Str` turns a present-null
 * into `""`, so `{Ref: null}` does not mean "unchanged" — it means "blank the
 * reference the account book holds". Every one of these builders emitted
 * `x ?? null` unconditionally, so an edit blanked whatever the ERP's column did
 * not answer for; on the SO that was `ref`, `address3` and `address4` on
 * essentially every ERP-created order (audit 2026-08-14, finding 10).
 *
 * Applied at the ONE place a header is built rather than per key, so the next
 * field added to one of these cannot reintroduce it.
 */
export const present = (o: Record<string, string | null>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o)) {
    const s = (v ?? '').trim();
    if (s) out[k] = s;
  }
  return out;
};

export const DOWNSTREAM: Record<'DO' | 'GR' | 'IV' | 'PI', AcDownstreamSpec> = {
  DO: {
    table: 'delivery_orders',
    itemTable: 'delivery_order_items',
    itemFk: 'delivery_order_id',
    sourceItemTable: 'mfg_sales_order_items',
    sourceFk: 'so_item_id',
    itemQtyCol: 'qty',
    sourceQtyCol: 'qty',
    headerCols: 'id, do_number, do_date, debtor_name, ref, phone, note, linked_ac_docno',
    itemCols: 'id, item_code, item_group, description, description2, qty, unit_price_sen, variants, linked_ac_dtlkey, created_at',
    docNoOf: (h) => String(h.do_number ?? h.id ?? ''),
    line: soLine,
    facts: (h) => ({
      /* THE DOCUMENT'S OWN DATE. `SalesHeader` is guarded — `var dt =
         Date(p, "DocDate"); if (dt.HasValue)` (AcSyncService.cs:2424) — so
         sending nothing does not blank it, it leaves `cmd.AddNew()`'s default,
         which is TODAY. The delivery order was dated by the operator and the
         drain runs on a five-minute cron, so "today" is the drain's day and not
         the delivery's: a DO raised at 23:58 or back-dated after the fact
         posted under the wrong date in a live account book, every time. */
      DocDate: str(h.do_date),
      DebtorName: str(h.debtor_name),
      Attention: str(h.debtor_name),
      Ref: str(h.ref),
      Phone1: str(h.phone),
      Note: str(h.note),
    }),
  },
  GR: {
    table: 'grns',
    itemTable: 'grn_items',
    itemFk: 'grn_id',
    sourceItemTable: 'purchase_order_items',
    sourceFk: 'purchase_order_item_id',
    itemQtyCol: 'qty_accepted',
    sourceQtyCol: 'qty',
    headerCols: 'id, grn_number, received_at, warehouse_id, delivery_note_ref, notes, linked_ac_docno',
    itemCols: 'id, item_code, item_group, description, description2, qty_accepted, unit_price_sen, variants, linked_ac_dtlkey, created_at',
    docNoOf: (h) => String(h.grn_number ?? h.id ?? ''),
    /* qty_ACCEPTED, not qty_received. AutoCount's GR line quantity is what
       entered stock, and qty_accepted is the number this ERP posts to stock and
       rolls up onto the PO. The received/rejected split has no AutoCount
       counterpart at all, so sending qty_received would make AutoCount's PO
       outstanding disagree with the ERP's by exactly the rejected quantity. */
    line: (r) => soLine({ ...r, qty: r.qty_accepted }),
    facts: (h, ctx) => ({
      DocDate: str(h.received_at),
      Ref: str(h.delivery_note_ref),
      Description: str(h.notes),
      SupplierDONo: str(h.delivery_note_ref),
      PurchaseLocation: ctx?.locationCode ?? null,
    }),
  },
  IV: {
    table: 'sales_invoices',
    itemTable: 'sales_invoice_items',
    itemFk: 'sales_invoice_id',
    sourceItemTable: 'delivery_order_items',
    sourceFk: 'do_item_id',
    itemQtyCol: 'qty',
    sourceQtyCol: 'qty',
    headerCols: 'id, invoice_number, invoice_date, debtor_name, ref, phone, note, linked_ac_docno',
    itemCols: 'id, item_code, item_group, description, description2, qty, unit_price_sen, variants, linked_ac_dtlkey, created_at',
    docNoOf: (h) => String(h.invoice_number ?? h.id ?? ''),
    line: soLine,
    facts: (h) => ({
      DocDate: str(h.invoice_date),
      DebtorName: str(h.debtor_name),
      Attention: str(h.debtor_name),
      Ref: str(h.ref),
      Phone1: str(h.phone),
      Note: str(h.note),
    }),
  },
  PI: {
    table: 'purchase_invoices',
    itemTable: 'purchase_invoice_items',
    itemFk: 'purchase_invoice_id',
    sourceItemTable: 'grn_items',
    sourceFk: 'grn_item_id',
    itemQtyCol: 'qty',
    sourceQtyCol: 'qty_accepted',
    headerCols: 'id, invoice_number, invoice_date, supplier_invoice_ref, notes, linked_ac_docno',
    itemCols: 'id, item_code, item_group, description, description2, qty, unit_price_sen, variants, linked_ac_dtlkey, created_at',
    docNoOf: (h) => String(h.invoice_number ?? h.id ?? ''),
    line: soLine,
    facts: (h) => ({
      DocDate: str(h.invoice_date),
      Ref: str(h.supplier_invoice_ref),
      Description: str(h.notes),
      SupplierInvoiceNo: str(h.supplier_invoice_ref),
    }),
  },
};

export const AC_EDIT_HEADER_KEYS: readonly string[] = [
  'DebtorName', 'CreditorName', 'Attention', 'Agent', 'Ref', 'Description',
  'SalesLocation', 'Phone1', 'InvAddr1', 'InvAddr2', 'InvAddr3', 'InvAddr4',
  'DeliverAddr1', 'DeliverAddr2', 'DeliverAddr3', 'DeliverAddr4',
  'DeliverContact', 'DeliverPhone1', 'Remark1', 'Remark2', 'Remark3', 'Remark4',
  'Note',
];

export const AC_TRANSFER_HEADER_KEYS: Record<'DO' | 'GR' | 'IV' | 'PI', readonly string[]> = {
  DO: ['DocDate', 'DocNo', 'Ref', 'Description', 'DisplayTerm', 'DebtorName', 'Attention', 'Phone1', 'Note'],
  IV: ['DocDate', 'DocNo', 'Ref', 'Description', 'DisplayTerm', 'DebtorName', 'Attention', 'Phone1', 'Note'],
  GR: ['DocDate', 'DocNo', 'Ref', 'Description', 'DisplayTerm', 'PurchaseLocation', 'SupplierDONo'],
  PI: ['DocDate', 'DocNo', 'Ref', 'Description', 'DisplayTerm', 'PurchaseLocation', 'SupplierInvoiceNo'],
};

const project = (
  facts: Record<string, string | null>,
  keys: readonly string[],
): Record<string, string> => {
  const allowed = new Set(keys);
  const narrowed: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(facts)) if (allowed.has(k)) narrowed[k] = v;
  return present(narrowed);
};

export function downstreamEditHeader(
  docType: 'DO' | 'GR' | 'IV' | 'PI',
  h: Record<string, unknown>,
  ctx?: AcHeaderCtx,
): Record<string, string> {
  return project(DOWNSTREAM[docType].facts(h, ctx), AC_EDIT_HEADER_KEYS);
}

export function downstreamTransferHeader(
  docType: 'DO' | 'GR' | 'IV' | 'PI',
  h: Record<string, unknown>,
  ctx?: AcHeaderCtx,
): Record<string, string> {
  return project(DOWNSTREAM[docType].facts(h, ctx), AC_TRANSFER_HEADER_KEYS[docType]);
}

export async function readConvertHeaderFacts(
  sb: Sb,
  docType: 'DO' | 'GR' | 'IV' | 'PI',
  id: string | null,
): Promise<{ header: Record<string, string>; notCarried: string[]; readFailed: boolean }> {
  const spec = DOWNSTREAM[docType];
  if (!id) {
    return {
      header: {},
      notCarried: ['the ERP did not name which document this conversion produced, so none of its header fields could be read'],
      readFailed: true,
    };
  }
  try {
    const row = await readOrThrow(`${spec.table} header`,
      sb.from(spec.table).select(spec.headerCols).eq('id', id).maybeSingle());
    if (!row) {
      return {
        header: {},
        notCarried: [`the ${spec.table} row for this document was not found, so none of its header fields could be read`],
        readFailed: true,
      };
    }
    const h = row as unknown as Record<string, unknown>;
    let locationCode: string | null = null;
    if (typeof h.warehouse_id === 'string' && h.warehouse_id.trim()) {
      const w = await readOrThrow('warehouses',
        sb.from('warehouses').select('id, code, name').eq('id', h.warehouse_id).maybeSingle());
      const rec = w as { code?: string | null; name?: string | null } | null;
      const raw = ((rec?.code ?? rec?.name ?? '') as string).trim() || null;
      locationCode = bookSpellingOrOwn(raw, LOCATION_MAP);
    }
    const ctx: AcHeaderCtx = { locationCode };
    return {
      header: downstreamTransferHeader(docType, h, ctx),
      notCarried: downstreamNotCarried(docType, h, ctx),
      readFailed: false,
    };
  } catch (e) {
    return {
      header: {},
      notCarried: [`the ERP could not read this document's own header (${(e as Error)?.message ?? 'read failed'}), so it was transferred with none of its own fields`],
      readFailed: true,
    };
  }
}

export function downstreamNotCarried(
  docType: 'DO' | 'GR' | 'IV' | 'PI',
  h: Record<string, unknown>,
  ctx?: AcHeaderCtx,
): string[] {
  const facts = DOWNSTREAM[docType].facts(h, ctx);
  const carried = new Set(AC_TRANSFER_HEADER_KEYS[docType]);
  const out: string[] = [];
  for (const [k, v] of Object.entries(facts)) {
    if (!carried.has(k)) out.push(`${k}: this transfer has no field for it (it reaches AutoCount only through an edit)`);
    else if (!(v ?? '').trim()) out.push(`${k}: the ERP document has none, so AutoCount keeps its own`);
  }
  return out;
}

export const CONVERT_TARGET: Record<'so_to_do' | 'po_to_gr' | 'do_to_iv' | 'gr_to_pi', 'DO' | 'GR' | 'IV' | 'PI'> = {
  so_to_do: 'DO', po_to_gr: 'GR', do_to_iv: 'IV', gr_to_pi: 'PI',
};

export async function readConvertSourceKeys(
  sb: Sb,
  op: Extract<AcOp, 'so_to_do' | 'po_to_gr' | 'do_to_iv' | 'gr_to_pi'>,
  docId: string | null,
): Promise<{ keys?: number[]; details?: AcTransferQty[]; refuse?: string }> {
  if (!docId) return {};
  try {
    const spec = DOWNSTREAM[CONVERT_TARGET[op]];
    const { data, error } = await inAcLineOrder(sb.from(spec.itemTable)
      .select(`id, ${spec.sourceFk}, ${spec.itemQtyCol}`).eq(spec.itemFk, docId));
    if (error || !data) return {};
    const rows = data as unknown as Record<string, unknown>[];
    if (!rows.length) return {};

    const sourceIds = [...new Set(
      rows.map((r) => r[spec.sourceFk]).filter((v): v is string => typeof v === 'string' && !!v),
    )];
    if (!sourceIds.length) return {};

    const taken = new Map<string, number>();
    for (const r of rows) {
      const id = r[spec.sourceFk];
      if (typeof id !== 'string' || !id) continue;
      const q = Number(r[spec.itemQtyCol]);
      taken.set(id, (taken.get(id) ?? 0) + (Number.isFinite(q) ? q : NaN));
    }

    const { data: src, error: sErr } = await sb.from(spec.sourceItemTable)
      .select(`id, linked_ac_dtlkey, ${spec.sourceQtyCol}`).in('id', sourceIds);
    if (sErr || !src) return {};
    const srcRows = src as unknown as Array<Record<string, unknown>>;

    /* ── ONE BOOK LINE IS OFTEN SEVERAL ERP LINES, AND THE SOFA IS WHY ───────
       AutoCount holds a sofa as ONE line. The ERP decomposes it into a line per
       piece, and every piece correctly carries that ONE line's DtlKey. Building
       the key list per ERP line therefore sends the same key twice, and the host
       counts what the book returned against what it was handed:

         of 3 line key(s) given, only 2 exist on a SO

       which reads as "a key is missing" and is not: all three are real and two
       are the same one. HC-DO-2609-004 and -009 spent their whole attempt budget
       on that sentence, and both parents are a sofa plus a pillow — measured in
       the book 2026-09-08: SO-013224 holds 901830 HOK-5535 SOFA and 901831
       HOK-LONG PILLOW, while the ERP holds three lines keyed 901830, 901830,
       901831.

       So the merge is by KEY, in first-seen order, and the accumulator carries
       how many ERP lines claimed each one — that count is what decides the
       quantity rules below. */
    const keys: number[] = [];
    const missing: string[] = [];
    const byKey = new Map<number, { took: number; had: number; erpLines: number }>();
    let qtyReadable = true;
    for (const id of sourceIds) {
      const row = srcRows.find((r) => String(r.id) === id);
      const k = row?.linked_ac_dtlkey;
      const n = k == null ? NaN : Number(k);
      if (!Number.isFinite(n) || n <= 0) { missing.push(id); continue; }
      const key = n as number;
      if (!byKey.has(key)) { keys.push(key); byKey.set(key, { took: 0, had: 0, erpLines: 0 }); }
      const acc = byKey.get(key) as { took: number; had: number; erpLines: number };
      acc.erpLines += 1;
      const took = taken.get(id);
      const had = Number(row?.[spec.sourceQtyCol]);
      if (took == null || !Number.isFinite(took) || !Number.isFinite(had) || took <= 0) {
        qtyReadable = false;
      } else {
        acc.took += took;
        acc.had += had;
      }
    }
    const keyIsPartial = (key: number): boolean => {
      const a = byKey.get(key);
      return !!a && a.took < a.had - 1e-9;
    };
    const siblings = new Map<number, { lines: number; qty: number; ids: string[] }>();
    if (keys.length) {
      const { data: sib, error: sibErr } = await sb.from(spec.sourceItemTable)
        .select(`id, linked_ac_dtlkey, ${spec.sourceQtyCol}`).in('linked_ac_dtlkey', keys);
      for (const r of (sibErr ? [] : (sib ?? []) as unknown as Array<Record<string, unknown>>)) {
        const n = Number(r.linked_ac_dtlkey);
        if (!Number.isFinite(n)) continue;
        const acc = siblings.get(n) ?? { lines: 0, qty: 0, ids: [] };
        acc.lines += 1;
        if (typeof r.id === 'string' && r.id) acc.ids.push(r.id);
        const q = Number(r[spec.sourceQtyCol]);
        if (Number.isFinite(q)) acc.qty += q;
        siblings.set(n, acc);
      }
    }
    const shared = keys.filter((key) => Math.max(
      byKey.get(key)?.erpLines ?? 0, siblings.get(key)?.lines ?? 0,
    ) > 1);
    /* ── WHEN DOES A SHARED LINE GO? THE OWNER'S ANSWER IS "WHEN IT IS WHOLE" ──
       Option C, chosen 2026-09-08: the shared line — a sofa — WAITS for the
       delivery that completes it, while every other line on the document goes on
       time. 「C 除了accessories 不看 就看sofa」: completeness is judged on the
       sofa's OWN pieces, so a pillow still in the warehouse never holds it back.
       Keying the decision on the shared DtlKey gives exactly that for free — a
       pillow has its own key and is a different question.

       AND IT IS COUNTED ACROSS EVERY DELIVERY, not just this one. A sofa shipped
       in two trips has each trip taking ONE piece, so "did THIS document take
       them all" answers no on the trip that completes it — the sofa would wait
       for ever. What decides it is whether every ERP line sharing that key has
       now been taken by SOME downstream document. The delivery that covers the
       last piece is the one that carries the sofa into the book.

       Best-effort like the sibling read above: unreadable coverage leaves the
       key in `waiting`, which holds the line back rather than sending it early.
       Holding is recoverable; a sofa in the book that is still in the warehouse
       is not. */
    const covered = new Set<string>();
    const sibIds = [...new Set(shared.flatMap((key) => siblings.get(key)?.ids ?? []))];
    if (sibIds.length) {
      const { data: cov, error: covErr } = await inAcLineOrder(sb.from(spec.itemTable)
        .select(`id, ${spec.sourceFk}`).in(spec.sourceFk, sibIds));
      for (const r of (covErr ? [] : (cov ?? []) as unknown as Array<Record<string, unknown>>)) {
        const src = r[spec.sourceFk];
        if (typeof src === 'string' && src) covered.add(src);
      }
    }
    const sharedIsWhole = (key: number): boolean => {
      const all = siblings.get(key);
      if (!all || !all.ids.length) return !keyIsPartial(key);
      if (!all.ids.every((id) => covered.has(id))) return false;
      return true;
    };
    if (!missing.length) {
      /* PARTIAL BY QUANTITY — "3 of 5 on this line" — is the ONE shape DtlKeys
         alone cannot express, and getting it wrong is silent: the service's
         AddPartialTransferDetail moves each named line's WHOLE outstanding
         quantity, so a delivery of 2 out of 5 booked 5 in a licensed account
         book and answered ok.
         `Details[].Qty` is how the service was taught to hear it (PlanTransfer,
         AcSyncService.cs), and it is ALL-OR-NOTHING PER DOCUMENT — a named key
         with no number would silently move its whole outstanding quantity — so
         every key gets one or none do.
         SENT ONLY WHEN THE TRANSFER REALLY IS PARTIAL. A quantity on the
         payload routes the service onto the documented PartialTransfer
         overloads, which it REFUSES to fall back from; the plain shape below is
         the one proven against this book on every conversion type. A refusal on
         a genuine 3-of-5 is recoverable and loud; the wrong quantity in the
         ledger is neither. Measured 2026-08-11 on the book: 10 of 60,939 sales
         order lines were ever partly transferred, so this branch is rare by
         construction and must not become the common path. */
      /* ── A SHARED KEY MAY NEVER CARRY A QUANTITY ─────────────────────────
         The two sides count in different units. AutoCount's sofa line is ONE
         sofa; the ERP's pieces are two or three lines that each say 1. Summing
         them gives 2 against a book line of 1, which is an OVER-TRANSFER of a
         licensed account book — the exact class of silent damage this function
         was written to prevent.

         Whole, it does not arise: no quantity is sent at all and the service
         moves each named line's outstanding, so the book's one sofa moves once.
         PARTLY shipped, it cannot be expressed and is REFUSED rather than
         approximated — "two of the three pieces" has no shape in a document
         that holds one line of one unit.

         THE OWNER CHOSE THE ANSWER ON 2026-09-08 — option C, and it is BUILT
         now: the shared line WAITS for the delivery that completes it while
         every other line on the document goes on time. The whole document used
         to be refused for it, which held a pillow hostage to a sofa. */
      if (shared.length) {
        const waiting = shared.filter((key) => !sharedIsWhole(key));
        if (waiting.length) {
          const ready = keys.filter((key) => !waiting.includes(key));
          /* NOTHING LEFT TO SEND is not a transfer with no lines — the service
             would fall back to every outstanding line on the source, which is
             the exact defect this function exists to prevent. It is a refusal,
             and the document goes when a later delivery completes the set. */
          if (!ready.length) {
            return {
              refuse:
                `every line on this ${op.replace('_to_', ' -> ').toUpperCase()} belongs to a line AutoCount holds `
                + 'as ONE — a sofa, which the ERP splits into a piece per line — and not all of its pieces have '
                + 'been delivered yet. The account book has no shape for part of a sofa, so it waits for the '
                + 'delivery that completes it and goes then. Nothing is lost and nothing needs doing.',
            };
          }
          return { keys: ready };
        }
        return { keys };
      }
      if (qtyReadable && keys.some(keyIsPartial)) {
        return { keys, details: keys.map((key) => ({ DtlKey: key, Qty: (byKey.get(key) as { took: number }).took })) };
      }
      return { keys };
    }

    const partial = await conversionIsPartial(sb, spec, sourceIds);
    if (!partial) return {};
    return {
      refuse:
        `this ${op.replace('_to_', ' -> ').toUpperCase()} transfers only ${sourceIds.length} of the `
        + `source document's lines, and ${missing.length} of them carry no AutoCount DtlKey, so the `
        + 'ERP cannot name the subset. Sending the conversion without DtlKeys would make AutoCount '
        + 'transfer EVERY outstanding line on the source — goods moving in the account book that did '
        + `not move here. Backfill scm.${spec.sourceItemTable}.linked_ac_dtlkey for the source `
        + 'document, then re-raise this document.',
    };
  } catch {
    return {};
  }
}

/**
 * Does this conversion leave any of the parent's lines behind?
 *
 * Answered against the ERP's own parent, not AutoCount's — this decides only
 * whether the FALLBACK ("transfer everything outstanding") is a safe
 * approximation, and the ERP's line set is what the fallback would be wrong
 * about. On any doubt the answer is "partial", because that is the branch that
 * refuses: a wrong "no, it is whole" would let the defect through.
 */
async function conversionIsPartial(
  sb: Sb,
  spec: AcDownstreamSpec,
  takenSourceIds: string[],
): Promise<boolean> {
  const parentFk: Record<AcLineTable, string | null> = {
    mfg_sales_order_items: 'doc_no',
    purchase_order_items: 'purchase_order_id',
    delivery_order_items: 'delivery_order_id',
    grn_items: 'grn_id',
    sales_invoice_items: null,
    purchase_invoice_items: null,
  };
  const fk = parentFk[spec.sourceItemTable];
  if (!fk) return true;
  try {
    /* EVERY taken line's parent, not just the first one's.
       A MERGED conversion draws lines from several source documents, and this
       used to read the parent of `takenSourceIds[0]` and compare that ONE
       document's line count against the total taken from ALL of them. Two
       sales orders of three lines each, five of the six shipped: the parent
       holds 3, the caller took 5, `3 > 5` is false — "whole document", no
       DtlKeys sent, and AutoCount transfers every outstanding line on both
       orders including the one the ERP left behind. That is D14 again, one
       level up, and it becomes reachable the moment a merge is allowed to
       enqueue at all. Counted per parent, any leftover anywhere is partial. */
    const { data: taken, error: tErr } = await sb.from(spec.sourceItemTable)
      .select(`id, ${fk}`).in('id', takenSourceIds);
    if (tErr || !taken) return true;
    const takenRows = taken as unknown as Record<string, unknown>[];
    if (takenRows.length !== takenSourceIds.length) return true;

    const takenByParent = new Map<string, number>();
    for (const r of takenRows) {
      const parentKey = r[fk];
      if (parentKey == null) return true;
      const k = String(parentKey);
      takenByParent.set(k, (takenByParent.get(k) ?? 0) + 1);
    }

    for (const [parentKey, takenHere] of takenByParent) {
      let q = sb.from(spec.sourceItemTable)
        .select('id', { count: 'exact', head: true }).eq(fk, parentKey);
      if (spec.sourceItemTable === 'mfg_sales_order_items') q = q.eq('cancelled', false);
      const { count, error: cErr } = await q;
      if (cErr || count == null) return true;
      if (count > takenHere) return true;
    }
    return false;
  } catch {
    return true;
  }
}

/**
 * The ERP lines of a freshly-created downstream document, positionally ordered,
 * so the DtlKeys AutoCount reports can be zipped onto them.
 *
 * Returns undefined on ANY doubt — no id, an unreadable table, or no lines.
 * Undefined means "do not attempt to store line identity", which is the safe
 * outcome: the document still syncs, and only a later edit is refused.
 */
export async function readConvertTargetLines(
  sb: Sb,
  op: Extract<AcOp, 'so_to_do' | 'po_to_gr' | 'do_to_iv' | 'gr_to_pi'>,
  docId: string | null,
): Promise<AcOutboxPayload['lineWriteback']> {
  if (!docId) return undefined;
  try {
    const spec = DOWNSTREAM[CONVERT_TARGET[op]];
    const { data, error } = await inAcLineOrder(
      sb.from(spec.itemTable).select(spec.itemCols).eq(spec.itemFk, docId));
    if (error || !data) return undefined;
    const rows = data as unknown as Record<string, unknown>[];
    if (!rows.length) return undefined;
    const lines = rows.map(spec.line);
    return {
      table: spec.itemTable,
      ids: rows.map((r) => String(r.id)),
      codes: lines.map((l) => l.item_code),
      desc2: lines.map((l) => composeDescription2(l)),
    };
  } catch {
    return undefined;
  }
}


export function isConvertOp(op: string): boolean {
  return Object.prototype.hasOwnProperty.call(CONVERT_TARGET, op);
}

export const SALES_CONVERSION = new Set(
  (Object.keys(CONVERT_TARGET) as Array<keyof typeof CONVERT_TARGET>)
    .filter((op) => CONVERT_TARGET[op] === 'DO' || CONVERT_TARGET[op] === 'IV'),
);

export const PURCHASE_CONVERSION = new Set<string>(
  Object.keys(CONVERT_TARGET).filter((op) => !SALES_CONVERSION.has(op as never)),
);

export const SUPPLIER_BEARING_SOURCE = new Set<AcLinkTable>(['purchase_orders', 'grns']);

export async function readConvertCreditor(
  sb: Sb,
  from: AcDocRef,
): Promise<{ CreditorCode: string; CreditorName?: string } | null> {
  try {
    if (!SUPPLIER_BEARING_SOURCE.has(from.table)) return null;
    const { data, error } = await sb.from(from.table)
      .select('supplier_id').eq(from.keyCol, from.key).maybeSingle();
    if (error || !data) return null;
    const supplierId = (data as Record<string, unknown>).supplier_id;
    if (!supplierId) return null;
    const { data: sup, error: supErr } = await sb.from('suppliers')
      .select('code, name').eq('id', String(supplierId)).maybeSingle();
    if (supErr) return null;
    const s = sup as { code?: string | null; name?: string | null } | null;
    const code = s?.code == null ? '' : String(s.code).trim();
    if (!code) return null;
    return { CreditorCode: code, ...(s?.name ? { CreditorName: String(s.name) } : {}) };
  } catch {
    return null;
  }
}
