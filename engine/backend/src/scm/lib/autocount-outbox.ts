import { isAutoCountSyncDisabled } from '../../services/autocount';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Env } from '../env';
import { getSupabaseService } from '../../db/supabase';
import { isWritebackEnabled } from './autocount-writeback-flag';
import { inAcLineOrder } from './ac-line-order'; import { poRaisedFromSo } from './so-po-raised';
import { claimOutboxRow, releaseExpiredClaims } from './autocount-claim';
import { splitSofaCode } from '../../services/autocount-sofa-collapse';
import { SO_PROCESSING_DATE_COLUMN } from '../shared/so-processing-date';
import {
  callAcService,
  LOCATION_MAP,
  BRANDING_MAP,
  VENUE_MAP,
  AC_DEBTOR_CODE,
  AC_PURCHASE_AGENT,
  bookSpelling,
  bookSpellingOrOwn,
  resolveAcAgent,
  soBranding,
  soInvoiceAddress,
  composeCreatePo,
  composeCreateSo,
  composeDescription2,
  composeDetails,
  composeEdit,
  clearedAcKeys,
  composePaymentUdf,
  composeSoToPo,
  acUdfDate,
  acUdfMoney,
  acServiceConfig,
  Desc2TooLongError,
  ItemCodeError,
  KeylessLineError,
  MissingAgentError,
  MissingCreditorError,
  AcSoToPoAlignmentError,
  MissingLocationError,
  MissingSalesLocationError,
  SofaCollapseError,
  type AcDocType,
  type AcOp,
  type AcCreatedLine,
  type AcRetiredLine,
  type ErpLine,
  type ErpPaymentRef,
} from '../../services/autocount-writeback';

export type { AcRetiredLine } from '../../services/autocount-writeback';
import { poEditHeader } from '../../services/autocount-po-supplier-dates';

import { mastersOf } from './autocount-masters';
import { soEditHeader } from './so-edit-header';
import {
  AcReadError, readOrThrow, readSoOutstandingSen, readSoPaymentRefs, readPoEnqueueShape,
  readWarehouseCode,
  withLocations,
} from './autocount-read';
import { backfillSoToPoKeys, poBodyForShape } from './autocount-so-to-po-keys';
import { acParentlessCreateReason, acNotCarriedReason } from './autocount-outbox-status';
import { lineIdentityGap, persistNewLineKeys, newLineTargetOf } from './autocount-line-keys';
import { attachPhotos } from './autocount-photo-attach';
import { erpOwnsPaymentText } from './ac-payement-owner';
import { readPoSourceSo } from './autocount-po-source-so';
import { resendHeldEdits } from './autocount-held-edit-resend';
import { isStaleKeyRefusal, recomposeStaleKeyedEdit, liveLineKeys, staleKeyReplacedNote } from './autocount-stale-key-recompose';
import { queueSoPoDocNos } from './autocount-so-po-doc-no';
import { readMfgProductBindings } from './supplier-bindings';
import {
  soLine,
  DOWNSTREAM,
  CONVERT_TARGET,
  readConvertSourceKeys,
  readConvertTargetLines,
  readConvertHeaderFacts,
  SALES_CONVERSION,
  PURCHASE_CONVERSION,
  readConvertCreditor,
  downstreamEditHeader,
  downstreamTransferHeader,
  downstreamNotCarried,
  type AcDownstreamSpec,
  type AcHeaderCtx,
} from './autocount-convert-lines';

import { acNotSentProblems, acNotCarriedProblems, type AcDocKind } from './ac-preflight';
import type { SaveProblem } from '../shared/so-save-problems';

type Sb = SupabaseClient<any, any, any>;

const AC_DOC_NOUN: Record<AcDocType, AcDocKind> = {
  SO: 'sales order', PO: 'purchase order', DO: 'document',
  GR: 'document', IV: 'document', PI: 'document',
};

export type AcEnqueueOutcome = { queued: boolean; problems: SaveProblem[] };

const AC_ENQUEUE_SILENT: AcEnqueueOutcome = { queued: false, problems: [] };

export const MAX_ATTEMPTS = 6;
const DRAIN_BATCH = 20;

export type AcLinkTable =
  | 'mfg_sales_orders'
  | 'purchase_orders'
  | 'delivery_orders'
  | 'grns'
  | 'sales_invoices'
  | 'purchase_invoices';

export type AcLineTable =
  | 'mfg_sales_order_items'
  | 'purchase_order_items'
  | 'delivery_order_items'
  | 'grn_items'
  | 'sales_invoice_items'
  | 'purchase_invoice_items';

export interface AcDocRef {
  table: AcLinkTable;
  keyCol: 'doc_no' | 'id';
  key: string;
}

export interface AcOutboxPayload {
  body: Record<string, unknown>;
  fromDoc?: AcDocRef;
  fromDocs?: AcDocRef[];
  photos?: Array<{ dtlKey: number; keys: string[] }>;
  selfDoc?: AcDocRef;
  writeback?: AcDocRef;
  lineWriteback?: {
    table: AcLineTable;
    ids: Array<string | string[]>;
    codes: string[];
    desc2?: Array<string | null>;
  };
  notCarried?: string[];
}

export interface AcOutboxRow {
  id: string;
  company_id: number;
  op: AcOp;
  doc_type: string;
  doc_no: string;
  doc_id: string | null;
  payload: AcOutboxPayload;
  status: string;
  attempts: number;
  dedupe_key: string | null;
}

export interface EnqueueInput {
  companyId: number | null | undefined;
  op: AcOp;
  docType: AcDocType;
  docNo: string;
  docId?: string | null;
  payload: AcOutboxPayload;
  dedupeKey?: string | null;
  createdBy?: number | null;
  status?: 'pending' | 'skipped';
  reason?: string | null;
}

export async function enqueueAcOp(sb: Sb, input: EnqueueInput): Promise<boolean> {
  try {
    if (input.companyId == null) return false;
    if (!(await isWritebackEnabled(sb, input.companyId))) return false;
    const { error } = await sb.from('autocount_outbox').insert({
      company_id: input.companyId,
      op: input.op,
      doc_type: input.docType,
      doc_no: input.docNo,
      doc_id: input.docId ?? null,
      payload: input.payload,
      dedupe_key: input.status === 'skipped' ? null : (input.dedupeKey ?? null),
      created_by: input.createdBy ?? null,
      status: input.status ?? 'pending',
      last_error: input.reason ?? null,
    });
    return !error;
  } catch {
    return false;
  }
}

/* emergency_contact_phone is AutoCount's DeliverPhone1 and `phone` is its
   Phone1 — two contacts, two columns (owner 2026-08-15). The cutover decided
   the pairing in this direction already: import-ac-outstanding-so.mjs:302 takes
   DeliverPhone1 when it differs from Phone1 and inserts it as
   emergency_contact_phone (:390/:412). Reading `phone` for both would put the
   customer's number in front of the driver.
   total_revenue_sen (or local_total_sen when it is 0 — a migrated order) +
   deposit_sen feed the BALANCE UDF; the third input is the payments ledger.
   readSoOutstandingSen takes the local_total_sen fallback since 2026-09-12, so
   it MUST stay in this select (omit it and a migrated order's UDF_BALANCE is
   dropped). NOT balance_sen — recomputeTotals rewrites that to the gross total. */
const SO_HEADER_COLS =
  'doc_no, so_date, debtor_name, agent, salesperson_id, sales_location, branding, venue, address1, address2, address3, address4, city, postcode, customer_state, phone, emergency_contact_phone, ref, customer_so_no, processing_date, customer_delivery_date, total_revenue_sen, local_total_sen, deposit_sen, linked_ac_docno';
const SO_ITEM_COLS =
  'id, item_code, item_group, branding, description, description2, qty, unit_price_sen, variants, linked_ac_dtlkey, cancelled, warehouse_id, line_delivery_date, photo_urls, line_no';
const PO_HEADER_COLS =
  'id, company_id, po_number, po_date, supplier_id, notes, purchase_location_id, linked_ac_docno, supplier_delivery_date_2, supplier_delivery_date_3, supplier_delivery_date_4';
const PO_ITEM_COLS =
  'id, item_code, item_group, description, description2, qty, unit_price_sen, variants, linked_ac_dtlkey, warehouse_id, delivery_date, photo_urls, line_no';

/**
 * The four DOWNSTREAM document types, described once.
 *
 * AcSyncService can edit all six (AcSyncService.cs:441-446) and cancel all six
 * (:421-426); until now the ERP could only reach SO and PO, because enqueueEdit
 * was typed to those two. These four differ from SO/PO in one structural way and
 * it shapes everything below: THEY HAVE NO CREATE. AutoCount builds a DO, GRN,
 * Invoice or Purchase Invoice only by transferring source lines
 * (AddPartialTransferDetail is the SDK's one primitive), so the operation that
 * brings one into the account book is its CONVERSION, and its line identity is
 * whatever AutoCount assigned during that conversion.
 *
 * WHAT IS DELIBERATELY ABSENT FROM EVERY `header` BELOW:
 *
 *   DocDate — the conversion set it, and the ERP's date column is not the same
 *     quantity. A GRN's is `received_at`, a timestamp; the DO's `do_date` and
 *     the shipment date are different facts. /edit applies only the keys it is
 *     GIVEN (AcSyncService.cs:460 `h.ContainsKey`), so omitting it leaves the
 *     book's own posting date alone. A wrong posting date is worse than none.
 *   Addresses — the DO and SI carry address1/2 + city/state/postcode, which is
 *     five ERP fields against AutoCount's four numbered lines. Any packing rule
 *     would be invented here rather than derived, so the keys are omitted and
 *     AutoCount keeps what the transfer gave it.
 *   Agent / SalesLocation — mapped through AGENT_MAP / LOCATION_MAP on the SO,
 *     where a miss yields null. Sending that null would BLANK a real agent on a
 *     document the ERP is not the authority for.
 */


async function readSalespersonName(sb: Sb, salespersonId: unknown): Promise<string | null> {
  const id = typeof salespersonId === 'string' ? salespersonId.trim() : '';
  if (!id) return null;
  const row = await readOrThrow('staff',
    sb.from('staff').select('name').eq('id', id).maybeSingle());
  const name = ((row as { name?: string | null } | null)?.name ?? '').trim();
  return name || null;
}

/**
 * Write a failed compose down instead of dropping it.
 *
 * Same rule as recordConvertSkipped: an operation the ERP will not send is
 * recorded with its reason, because a divergence that is written down can be
 * found and one that is silently dropped cannot. Best-effort and never throws —
 * the caller is a route handler that has already committed the user's document.
 *
 * TWO kinds of refusal reach here and they are not the same thing:
 *
 *   AcReadError       — the ERP could not read its own document. The operation
 *                       was never composed. Transient, or a schema bug.
 *   KeylessLineError  — the ERP read the document perfectly well and DECLINED to
 *                       send it, because a line has no AutoCount DtlKey and
 *                       sending it would append duplicates into the live account
 *                       book. A data gap with a known remedy: backfill the line
 *                       keys for that document.
 *   SofaCollapseError — a sofa build cannot be folded into AutoCount's one-line
 *                       shape without inventing Desc2 text (D9).
 *   ItemCodeError     — a line has no single AutoCount ItemCode (D10): either
 *                       the cutover map has never heard of it, or it maps to
 *                       several items and the document names no supplier.
 *   Desc2TooLongError — the line's Further Description is over nvarchar(100).
 *                       SQL Server refuses the Save and takes the document with
 *                       it, and truncating a specification is a wrong
 *                       instruction rather than a short one (7q).
 *   MissingAgentError — the order names no salesperson AutoCount can be given,
 *                       and a blank one is refused by FK_SO_SalesAgent (the
 *                       2026-08-13 go-live failure). MissingLocationError's
 *                       twin, one level up.
 *   MissingSalesLocationError
 *                     — the SO names no stock location and has no live line to
 *                       take one from. FK_SO_SalesLocation.
 *   MissingCreditorError
 *                     — the PO's supplier has no `scm.suppliers.code`, and
 *                       CreatePo assigns CreditorCode DIRECTLY. FK_PO_Creditor.
 *
 * All of them must land in the outbox. A refusal nobody can see is
 * indistinguishable from a write-back that quietly stopped working.
 */
async function noteReadFailure(
  sb: Sb,
  e: unknown,
  ctx: { companyId: number; op: AcOp; docType: EnqueueInput['docType']; docNo: string; docId?: string | null },
): Promise<SaveProblem[]> {
  const refused = e instanceof KeylessLineError
    || e instanceof SofaCollapseError
    || e instanceof ItemCodeError
    || e instanceof Desc2TooLongError
    || e instanceof MissingLocationError
    || e instanceof MissingAgentError
    || e instanceof MissingSalesLocationError
    || e instanceof MissingCreditorError
    || e instanceof AcSoToPoAlignmentError;
  const named = refused || e instanceof AcReadError;
  const message = (e as Error).message;
  // eslint-disable-next-line no-console
  console.error(
    refused
      ? `[autocount-outbox] ${ctx.op} REFUSED, nothing queued for AutoCount (${(e as Error).name}):`
      : `[autocount-outbox] ${ctx.op} compose read failed — NOTHING queued for AutoCount:`,
    ctx.docNo,
    message,
  );
  try {
    await enqueueAcOp(sb, {
      companyId: ctx.companyId,
      op: ctx.op,
      docType: ctx.docType,
      docNo: ctx.docNo,
      docId: ctx.docId ?? null,
      payload: { body: {} },
      status: 'skipped',
      reason: refused
        ? `refused, nothing sent (${(e as Error).name}): ${message}`
        : `compose failed, nothing sent: ${named ? '' : `(${(e as Error).name}) `}${message}`,
    });
  } catch { /* the note is best-effort; the log above is the floor */ }
  return acNotSentProblems(e, AC_DOC_NOUN[ctx.docType] ?? 'document');
}

export async function enqueueSoCreate(
  sb: Sb,
  opts: { companyId: number | null | undefined; docNo: string; createdBy?: number | null },
): Promise<AcEnqueueOutcome> {
  try {
    if (opts.companyId == null) return AC_ENQUEUE_SILENT;
    if (!(await isWritebackEnabled(sb, opts.companyId))) return AC_ENQUEUE_SILENT;
    const header = await readOrThrow('mfg_sales_orders header',
      sb.from('mfg_sales_orders').select(SO_HEADER_COLS).eq('doc_no', opts.docNo).maybeSingle());
    if (!header) return AC_ENQUEUE_SILENT;
    /* A cutover-imported SO ALREADY exists in AutoCount (mig 0271). Creating it
       again would duplicate the order in the live book. */
    if ((header as { linked_ac_docno?: string | null }).linked_ac_docno) return AC_ENQUEUE_SILENT;
    const items = await readOrThrow('mfg_sales_order_items',
      inAcLineOrder(sb.from('mfg_sales_order_items').select(SO_ITEM_COLS).eq('doc_no', opts.docNo)));
    const rows = (items ?? []) as Record<string, unknown>[];
    const lines = await withLocations(sb, rows, rows.map(soLine));
    const bindings = await bindingsFor(sb, opts.companyId, lines.map((l) => l.item_code));
    const { collapsed, details } = composeDetails(lines, { bindings });
    const salespersonName = await readSalespersonName(
      sb, (header as Record<string, unknown>).salesperson_id);
    const outstandingSen = await readSoOutstandingSen(sb, header as Record<string, unknown>);
    const paymentRefs = await readSoPaymentRefs(sb, opts.docNo);
    const body = composeCreateSo(
      header as never, lines, salespersonName, outstandingSen, paymentRefs, { bindings });
    return { queued: await enqueueAcOp(sb, {
      companyId: opts.companyId,
      op: 'create_so',
      docType: 'SO',
      docNo: opts.docNo,
      payload: {
        body: body as unknown as Record<string, unknown>,
        writeback: { table: 'mfg_sales_orders', keyCol: 'doc_no', key: opts.docNo },
        lineWriteback: {
          table: 'mfg_sales_order_items',
          ids: collapsed.map((c) => c.sourceIndexes.map((i) => String(rows[i].id))),
          codes: details.map((d) => d.ItemCode),
        },
      },
      dedupeKey: `create_so:${opts.docNo}`,
      createdBy: opts.createdBy ?? null,
    }), problems: [] };
  } catch (e) {
    const problems = await noteReadFailure(sb, e, { companyId: opts.companyId as number, op: 'create_so', docType: 'SO', docNo: opts.docNo });
    return { queued: false, problems };
  }
}

async function readPoHeader(sb: Sb, poId: string) {
  const header = await readOrThrow('purchase_orders header',
    sb.from('purchase_orders').select(PO_HEADER_COLS).eq('id', poId).maybeSingle());
  if (!header) return null;
  const h = header as Record<string, unknown>;
  const supplier = h.supplier_id
    ? await readOrThrow('suppliers',
      sb.from('suppliers').select('code, name').eq('id', String(h.supplier_id)).maybeSingle())
    : null;
  const s = supplier as { code?: string | null; name?: string | null } | null;
  const purchaseLocation = await readWarehouseCode(sb, h.purchase_location_id);
  return {
    id: String(h.id ?? poId),
    company_id: (h.company_id as number | null) ?? null,
    supplier_id: h.supplier_id == null ? null : String(h.supplier_id),
    po_number: String(h.po_number ?? ''),
    po_date: (h.po_date as string | null) ?? null,
    creditor_code: s?.code ?? null,
    creditor_name: s?.name ?? null,
    agent: AC_PURCHASE_AGENT,
    ...(await readPoSourceSo(sb, String(h.id ?? poId))),
    notes: (h.notes as string | null) ?? null,
    purchase_location: purchaseLocation,
    linked_ac_docno: (h.linked_ac_docno as string | null) ?? null,
    supplier_delivery_date_2: (h.supplier_delivery_date_2 as string | null) ?? null,
    supplier_delivery_date_3: (h.supplier_delivery_date_3 as string | null) ?? null,
    supplier_delivery_date_4: (h.supplier_delivery_date_4 as string | null) ?? null,
  };
}

export async function enqueuePoCreate(
  sb: Sb,
  opts: { companyId: number | null | undefined; poId: string; createdBy?: number | null },
): Promise<AcEnqueueOutcome> {
  let poNumber = opts.poId;
  try {
    if (opts.companyId == null) return AC_ENQUEUE_SILENT;
    if (!(await isWritebackEnabled(sb, opts.companyId))) return AC_ENQUEUE_SILENT;
    const header = await readPoHeader(sb, opts.poId);
    if (!header) return AC_ENQUEUE_SILENT;
    poNumber = header.po_number || opts.poId;
    if (header.linked_ac_docno) return AC_ENQUEUE_SILENT;
    const items = await readOrThrow('purchase_order_items',
      inAcLineOrder(sb.from('purchase_order_items').select(PO_ITEM_COLS).eq('purchase_order_id', opts.poId)));
    const rows = (items ?? []) as Record<string, unknown>[];
    const lines = await withLocations(sb, rows, rows.map(soLine));
    const bindings = await bindingsFor(sb, opts.companyId, lines.map((l) => l.item_code), header.supplier_id);

    const { shape } = await readPoEnqueueShape(sb, opts.poId);
    const forTransfer = shape.kind === 'transfer';
    const { collapsed, details } = composeDetails(lines, { supplierCode: header.creditor_code, bindings, forTransfer });
    const body = composeCreatePo(header, lines, { bindings, forTransfer });

    return { queued: await enqueueAcOp(sb, {
      companyId: opts.companyId,
      op: shape.kind === 'create' ? 'create_po' : 'so_to_po',
      docType: 'PO',
      docNo: header.po_number,
      docId: opts.poId,
      payload: {
        body: poBodyForShape(shape, body as never, details),
        ...(shape.kind === 'transfer' || shape.kind === 'wait'
          ? { fromDoc: { table: 'mfg_sales_orders', keyCol: 'doc_no', key: shape.fromSoDocNo } as AcDocRef }
          : {}),
        writeback: { table: 'purchase_orders', keyCol: 'id', key: opts.poId },
        lineWriteback: {
          table: 'purchase_order_items',
          ids: collapsed.map((c) => c.sourceIndexes.map((i) => String(rows[i].id))),
          codes: details.map((d) => d.ItemCode),
        },
      },
      dedupeKey: `create_po:${opts.poId}`,
      createdBy: opts.createdBy ?? null,
    }), problems: [] };
  } catch (e) {
    const problems = await noteReadFailure(sb, e, {
      companyId: opts.companyId as number, op: 'create_po', docType: 'PO', docNo: poNumber, docId: opts.poId,
    });
    return { queued: false, problems };
  }
}

export async function enqueueConvert(
  sb: Sb,
  opts: {
    companyId: number | null | undefined;
    op: Extract<AcOp, 'so_to_do' | 'po_to_gr' | 'do_to_iv' | 'gr_to_pi'>;
    from: AcDocRef | AcDocRef[];
    to: AcDocRef;
    docType: 'DO' | 'IV' | 'GR' | 'PI';
    docNo: string;
    docId?: string | null;
    docDate?: string | null;
    ref?: string | null;
    createdBy?: number | null;
  },
): Promise<AcEnqueueOutcome> {
  const source = await readConvertSourceKeys(sb, opts.op, opts.docId ?? null);
  if (source.refuse) {
    await recordConvertSkipped(sb, {
      companyId: opts.companyId,
      op: opts.op,
      docType: opts.docType,
      docNo: opts.docNo,
      docId: opts.docId ?? null,
      reason: source.refuse,
      createdBy: opts.createdBy ?? null,
    });
    return AC_ENQUEUE_SILENT;
  }
  const froms = Array.isArray(opts.from) ? opts.from : [opts.from];
  if (!froms.length) return AC_ENQUEUE_SILENT;
  const creditor = PURCHASE_CONVERSION.has(opts.op)
    ? await readConvertCreditor(sb, froms[0])
    : null;
  const own = await readConvertHeaderFacts(sb, opts.docType, opts.docId ?? null);
  const queued = await enqueueAcOp(sb, {
    companyId: opts.companyId,
    op: opts.op,
    docType: opts.docType,
    docNo: opts.docNo,
    docId: opts.docId ?? null,
    payload: {
      /* DtlKeys NAMES THE SUBSET. Omitting it makes AcSyncService fall through
         to DtlKeys() and transfer EVERY still-outstanding line on the parent
         (AcSyncService.cs:382-411) — so a delivery order shipping 2 of a sales
         order's 5 lines produced an AutoCount DO of all 5, moving stock in the
         account book that never moved here. Partial shipment is the daily case,
         not an edge one, so the ERP has to say which lines it took.
         readConvertSourceKeys returns the keys only when it can name EVERY
         source line; otherwise it either refuses (above) or leaves the field
         off for a whole-document transfer, where "all outstanding" is the same
         answer and AutoCount's own book is the better authority on it. */
      body: {
        DocNo: opts.docNo ?? null,
        ...own.header,
        ...(opts.docDate ? { DocDate: opts.docDate } : {}),
        ...(opts.ref ? { Ref: opts.ref } : {}),
        ...(SALES_CONVERSION.has(opts.op) ? { DebtorCode: AC_DEBTOR_CODE } : {}),
        ...(creditor ?? {}),
        ...(source.keys ? { DtlKeys: source.keys } : {}),
        /* PARTIAL BY QUANTITY, and only then. readConvertSourceKeys returns
           this exclusively when some source line is being taken in PART —
           "3 of 5" — because a quantity on the payload routes AcSyncService
           onto the documented PartialTransfer overloads, which it refuses to
           fall back from. Without it the service moves each named line's WHOLE
           outstanding quantity: a delivery of 2 out of 5 booked 5 in a licensed
           account book and answered ok. */
        ...(source.details ? { Details: source.details } : {}),
      },
      ...(froms.length === 1 ? { fromDoc: froms[0] } : { fromDocs: froms }),
      writeback: opts.to,
      lineWriteback: await readConvertTargetLines(sb, opts.op, opts.docId ?? null),
      ...(own.notCarried.length ? { notCarried: own.notCarried } : {}),
    },
    dedupeKey: `${opts.op}:${opts.docId ?? opts.docNo}`,
    reason: acNotCarriedReason(own.notCarried),
    createdBy: opts.createdBy ?? null,
  });
  return { queued, problems: queued ? acNotCarriedProblems(own.notCarried, AC_DOC_KIND[opts.docType]) : [] };
}

const AC_DOC_KIND: Record<'DO' | 'IV' | 'GR' | 'PI', AcDocKind> = {
  DO: 'delivery order', IV: 'invoice', GR: 'goods receipt', PI: 'purchase invoice',
};

const LINE_CODE_COL: Record<AcLineTable, string> = {
  mfg_sales_order_items: 'item_code',
  purchase_order_items: 'item_code',
  delivery_order_items: 'item_code',
  grn_items: 'item_code',
  sales_invoice_items: 'item_code',
  purchase_invoice_items: 'item_code',
};

export async function retiredLineOf(
  sb: Sb,
  table: AcLineTable,
  itemId: string,
): Promise<AcRetiredLine[]> {
  try {
    const codeCol = LINE_CODE_COL[table];
    const { data, error } = await sb.from(table)
      .select(`${codeCol}, description2, linked_ac_dtlkey`).eq('id', itemId).maybeSingle();
    if (error || !data) return [];
    const r = data as unknown as Record<string, unknown>;
    const n = r.linked_ac_dtlkey == null ? NaN : Number(r.linked_ac_dtlkey);
    if (!Number.isFinite(n) || n <= 0) return [];
    const desc2 = r.description2 == null ? undefined : String(r.description2);
    return [{ DtlKey: n, ItemCode: String(r[codeCol] ?? ''), ...(desc2 ? { Desc2: desc2 } : {}), Gone: 'deleted' as const }];
  } catch {
    return [];
  }
}

/**
 * Record a conversion the ERP will NOT send, and why.
 *
 * THE MERGED CONVERSION IS NO LONGER ONE OF THESE. This comment used to say
 * that AutoCount has no shape for several Sales Orders on one Delivery Order,
 * and that was true of the primitive: `AddPartialTransferDetail` refuses a key
 * array drawn from more than one source document — measured on the live book
 * 2026-08-16, `InvalidTransferItemException`. It was never true of the TARGET.
 * `PlanTransfer` now takes `FromDocNos`, the documented `FullTransfer` takes an
 * array of document numbers, and the by-line shape groups the keys per source
 * and invokes the primitive once per group. So a merge is enqueued like any
 * other conversion (`enqueueConvert` with an array) and no longer skipped.
 *
 * What still reaches this function: a conversion whose source lines cannot be
 * NAMED — `readConvertSourceKeys` refusing a partial transfer whose source
 * lines carry no DtlKey — and, through `recordParentlessCreate`, a document
 * with no source document at all. Both are still real, and both are still
 * written down rather than dropped: a shipment that exists in one system and
 * not the other must have something to find it by.
 */
export async function recordConvertSkipped(
  sb: Sb,
  opts: {
    companyId: number | null | undefined;
    op: Extract<AcOp, 'so_to_do' | 'po_to_gr' | 'do_to_iv' | 'gr_to_pi'>;
    docType: 'DO' | 'IV' | 'GR' | 'PI';
    docNo: string;
    docId?: string | null;
    reason: string;
    createdBy?: number | null;
  },
): Promise<boolean> {
  return enqueueAcOp(sb, {
    companyId: opts.companyId,
    op: opts.op,
    docType: opts.docType,
    docNo: opts.docNo,
    docId: opts.docId ?? null,
    payload: { body: {} },
    status: 'skipped',
    reason: opts.reason,
    createdBy: opts.createdBy ?? null,
  });
}

export async function recordParentlessCreate(
  sb: Sb,
  opts: {
    companyId: number | null | undefined;
    docType: 'DO' | 'IV' | 'GR' | 'PI';
    docNo: string;
    docId?: string | null;
    missing: string;
    createdBy?: number | null;
  },
): Promise<boolean> {
  const OP: Record<'DO' | 'IV' | 'GR' | 'PI', Extract<AcOp, 'so_to_do' | 'po_to_gr' | 'do_to_iv' | 'gr_to_pi'>> = {
    DO: 'so_to_do', GR: 'po_to_gr', IV: 'do_to_iv', PI: 'gr_to_pi',
  };
  return recordConvertSkipped(sb, {
    companyId: opts.companyId,
    op: OP[opts.docType],
    docType: opts.docType,
    docNo: opts.docNo,
    docId: opts.docId ?? null,
    reason: acParentlessCreateReason(opts.missing),
    createdBy: opts.createdBy ?? null,
  });
}

/**
 * REFUSE a GRN whose linked_ac_docno is its source PO's number, not its own.
 *
 * MEASURED ON PRODUCTION, 2026-08-11: all 291 linked GRNs in company 1 point at
 * a PO. `HC-GRN-000001 -> PO-000136`, and PO-000136 is in the book's PO table
 * and in no GR table. This is not corruption — it is a deliberate cutover
 * convention that check-truth-scope.mjs:161 already documents and that
 * contradicts 0276's own COMMENT: the creating script wrote the PO's AutoCount
 * number into the GRN's column, and the real AutoCount GR numbers live on the
 * PO in `linked_ac_grn_docnos`.
 *
 * WHY THIS MUST BE A REFUSAL AND NOT A REPAIR HERE. The drain resolves a
 * cancel's and an edit's `DocNo` from `selfDoc.linked_ac_docno`, so without this
 * guard a GRN cancel asks a LIVE ACCOUNT BOOK to cancel `GR PO-000136`. In
 * practice AcSyncService would fail loudly — `GoodsReceivedNoteCommand` looks a
 * GRN up by its own number and finds none — but "it happens to fail" is not a
 * safety property, and it would burn six attempts and land a confusing row in
 * 'failed' every time. A wrong value is worse than a blank: the ERP refuses to
 * send it, writes down which document and why, and a later lane can decide what
 * the GRN's real AutoCount number is. Picking one from
 * `linked_ac_grn_docnos` would be a guess — a PO received in several deliveries
 * has SEVERAL, and none of them is "this ERP GRN".
 */
async function grnLinkIsReallyAPo(sb: Sb, grnId: string): Promise<string | null> {
  try {
    const { data: g, error: gErr } = await sb.from('grns')
      .select('grn_number, linked_ac_docno').eq('id', grnId).maybeSingle();
    if (gErr || !g) return null;
    const link = (g as { linked_ac_docno: string | null }).linked_ac_docno;
    if (!link) return null;
    const { data: po, error: pErr } = await sb.from('purchase_orders')
      .select('po_number').eq('linked_ac_docno', link).limit(1).maybeSingle();
    if (pErr || !po) return null;
    return `its linked_ac_docno is "${link}", which is the AutoCount number of purchase order `
      + `${(po as { po_number: string }).po_number}, not of this goods receipt. The cutover wrote the `
      + 'PO\'s number here (see scm.purchase_orders.linked_ac_grn_docnos for the real GR numbers), '
      + 'so sending it would name the wrong document in a live account book.';
  } catch {
    return null;
  }
}

/* Conts, migration 0136: an opening invoice or bill is AutoCount's own outstanding document, carried in under its
   AutoCount number after AutoCount's books for that month were closed. The account book holds the original; nothing
   done to the ERP's copy travels back. A read that does not answer sends nothing either. */
async function openingDocRefusal(sb: Sb, docType: AcDocType, docId: string | null | undefined): Promise<string | null> {
  const table = docType === 'IV' ? 'sales_invoices' : docType === 'PI' ? 'purchase_invoices' : null;
  if (!table || !docId) return null;
  const { data, error } = await sb.from(table).select('opening_balance').eq('id', docId).maybeSingle();
  if (error) return `could not check whether this is an opening balance (${error.message}), so nothing was sent`;
  return (data as { opening_balance?: boolean | null } | null)?.opening_balance === true
    ? 'an opening balance carried in from AutoCount: AutoCount holds the original, which the ERP does not change'
    : null;
}

/**
 * Cancel.
 *
 * If the operation that would BRING this document into AutoCount is still
 * sitting in the outbox, the right answer is not to create-then-cancel in a
 * live account book: mark that row 'skipped' and queue nothing. For an SO or PO
 * that operation is its create; for a DO or GRN it is the conversion that
 * produces it, since neither has a create of its own.
 */
export async function enqueueCancel(
  sb: Sb,
  opts: {
    companyId: number | null | undefined;
    docType: AcDocType;
    docNo: string;
    self: AcDocRef;
    docId?: string | null;
    createdBy?: number | null;
  },
): Promise<boolean> {
  try {
    if (opts.companyId == null) return false;
    if (!(await isWritebackEnabled(sb, opts.companyId))) return false;
    const opening = await openingDocRefusal(sb, opts.docType, opts.docId);
    if (opening) {
      await enqueueAcOp(sb, {
        companyId: opts.companyId, op: 'cancel', docType: opts.docType, docNo: opts.docNo, docId: opts.docId ?? null,
        payload: { body: {} }, status: 'skipped', reason: `not cancelled in AutoCount: ${opening}`, createdBy: opts.createdBy ?? null,
      });
      return false;
    }
    const pending = await findPendingOriginatingOp(sb, opts.companyId, opts.docType, opts.docNo, opts.docId ?? null);
    if (pending) {
      await sb.from('autocount_outbox')
        .update({
          status: 'skipped',
          last_error: 'cancelled in the ERP before it was written to AutoCount',
          updated_at: new Date().toISOString(),
        })
        .eq('id', pending.id);
      return false;
    }
    const mislinked = opts.docType === 'GR' && opts.docId
      ? await grnLinkIsReallyAPo(sb, opts.docId)
      : null;
    if (mislinked) {
      await enqueueAcOp(sb, {
        companyId: opts.companyId,
        op: 'cancel',
        docType: opts.docType,
        docNo: opts.docNo,
        docId: opts.docId ?? null,
        payload: { body: {} },
        status: 'skipped',
        reason: `refused to cancel in AutoCount: ${mislinked}`,
        createdBy: opts.createdBy ?? null,
      });
      return false;
    }
    return await enqueueAcOp(sb, {
      companyId: opts.companyId,
      op: 'cancel',
      docType: opts.docType,
      docNo: opts.docNo,
      docId: opts.docId ?? null,
      payload: { body: { DocType: opts.docType }, selfDoc: opts.self },
      dedupeKey: `cancel:${opts.docType}:${opts.docNo}`,
      createdBy: opts.createdBy ?? null,
    });
  } catch {
    return false;
  }
}

export async function enqueueEdit(
  sb: Sb,
  opts: {
    companyId: number | null | undefined;
    docType: AcDocType;
    docNo?: string | null;
    docId?: string | null;
    createdBy?: number | null;
    /**
     * ERP row ids this very request INSERTED.
     *
     * A keyless line means two opposite things - just added, or never
     * backfilled - and guessing "added" appends a second copy of a line the
     * account book already holds. The ERP is therefore not allowed to infer it:
     * the route that did the adding says so, and composeEdit honours it only
     * when every keyless line on the document is one of these.
     */
    newLineIds?: string[];
    /**
     * Lines the ERP has just HARD-DELETED, named by the AutoCount key the row
     * carried. Composed from the document as it is now, so a deleted line is
     * simply absent — and /edit applies only the lines it is given, which would
     * leave the account book holding it live, outstanding and transferable. The
     * delete route has to say so explicitly, and this is how.
     */
    retire?: AcRetiredLine[];
    rebuild?: boolean;
    touchedFields?: readonly string[];
  },
): Promise<boolean> {
  let resolvedDocNo: string | null = null;
  try {
    if (opts.companyId == null) return false;
    if (!(await isWritebackEnabled(sb, opts.companyId))) return false;
    const opening = await openingDocRefusal(sb, opts.docType, opts.docId);
    if (opening) {
      await enqueueAcOp(sb, {
        companyId: opts.companyId, op: 'edit', docType: opts.docType, docNo: String(opts.docNo ?? opts.docId), docId: opts.docId ?? null,
        payload: { body: {} }, status: 'skipped', reason: `not edited in AutoCount: ${opening}`, createdBy: opts.createdBy ?? null,
      });
      return false;
    }

    const retired = (opts.retire ?? []).filter((r) => Number.isFinite(Number(r.DtlKey)));
    const composed = opts.docType === 'SO'
      ? await composeSoState(sb, String(opts.docNo), retired, opts.newLineIds, opts.touchedFields, opts.rebuild ?? false)
      : opts.docType === 'PO'
        ? await composePoState(sb, String(opts.docId ?? opts.docNo), retired, opts.newLineIds, opts.rebuild ?? false)
        : await composeDownstreamState(sb, opts.docType, String(opts.docId ?? opts.docNo), retired, opts.newLineIds);
    if (!composed) return false;
    const docNo = (resolvedDocNo = composed.docNo);

    const pending = await findPendingOriginatingOp(sb, opts.companyId, opts.docType, docNo, opts.docId ?? null);
    if (pending) {
      /* SO / PO: the create is still unsent, so fold the new state INTO it.
         Queueing an edit behind a stale create would push the pre-edit order
         into AutoCount and then correct it, which is visible in the live book. */
      if (composed.create) {
        const { error } = await sb.from('autocount_outbox')
          .update({
            payload: { ...(pending.payload ?? {}), body: composed.create() },
            updated_at: new Date().toISOString(),
          })
          .eq('id', pending.id);
        return !error;
      }
      /* DO / GRN / IV / PI: there is no create to fold into — the pending row is
         a CONVERSION, and its payload is a FromDocNo plus header overrides. The
         body must not be touched or the conversion is destroyed.

         And the edit genuinely cannot be carried: a conversion transfers the
         PARENT document's outstanding lines, so when this one drains AutoCount
         will build the document from the source, not from the state the
         operator just saved. That is a real divergence in the window between
         creating a downstream document and its conversion draining, so it is
         WRITTEN DOWN rather than dropped. */
      await enqueueAcOp(sb, {
        companyId: opts.companyId,
        op: 'edit',
        docType: opts.docType,
        docNo,
        docId: opts.docId ?? null,
        payload: { body: {} },
        status: 'skipped',
        reason:
          `edited before its AutoCount counterpart existed: the ${opts.docType} conversion is `
          + 'still queued and will transfer the source document\'s lines, not this edit. '
          + 'Re-save the document once the conversion has drained.',
        createdBy: opts.createdBy ?? null,
      });
      return false;
    }

    if (!composed.linkedAcDocNo) return false;

    /* Same refusal as the cancel path, for the same reason: the drain resolves
       an edit's DocNo from linked_ac_docno, and every linked GRN in production
       carries its PO's number there. Editing "GR PO-000136" names a document
       the account book does not have under that type. */
    const mislinked = opts.docType === 'GR' && opts.docId
      ? await grnLinkIsReallyAPo(sb, opts.docId)
      : null;
    if (mislinked) {
      await enqueueAcOp(sb, {
        companyId: opts.companyId,
        op: 'edit',
        docType: opts.docType,
        docNo,
        docId: opts.docId ?? null,
        payload: { body: {} },
        status: 'skipped',
        reason: `refused to edit in AutoCount: ${mislinked}`,
        createdBy: opts.createdBy ?? null,
      });
      return false;
    }

    return await enqueueAcOp(sb, {
      companyId: opts.companyId,
      op: 'edit',
      docType: opts.docType,
      docNo,
      docId: opts.docId ?? null,
      payload: {
        body: composed.edit() as unknown as Record<string, unknown>,
        selfDoc: composed.self,
        ...(composed.photos ? { photos: composed.photos } : {}),
      },
      dedupeKey: null,
      createdBy: opts.createdBy ?? null,
    });
  } catch (e) {
    await noteReadFailure(sb, e, {
      companyId: opts.companyId as number,
      op: 'edit',
      docType: opts.docType,
      docNo: String(resolvedDocNo ?? opts.docNo ?? opts.docId ?? ''),
      docId: opts.docId ?? null,
    });
    return false;
  }
}

async function findPendingOriginatingOp(
  sb: Sb,
  companyId: number,
  docType: string,
  docNo: string,
  docId?: string | null,
): Promise<{ id: string; payload: AcOutboxPayload } | null> {
  let q = sb.from('autocount_outbox')
    .select('id, payload')
    .eq('company_id', companyId)
    .eq('doc_type', docType)
    .in('op', ['create_so', 'create_po', 'so_to_do', 'po_to_gr', 'do_to_iv', 'gr_to_pi'])
    .eq('status', 'pending');
  /* A PO is addressed by id everywhere in its router; an SO by its number.
     Match on whichever the caller actually has, or a PO edit would miss its own
     pending create and push a stale order into the live book. */
  q = docId ? q.eq('doc_id', docId) : q.eq('doc_no', docNo);
  const { data } = await q.maybeSingle();
  return (data as { id: string; payload: AcOutboxPayload } | null) ?? null;
}

async function composeDownstreamState(
  sb: Sb, docType: 'DO' | 'GR' | 'IV' | 'PI', id: string,
  retired: AcRetiredLine[] = [], newLineIds?: string[],
) {
  const spec = DOWNSTREAM[docType];
  const header = await readOrThrow(`${spec.table} header`,
    sb.from(spec.table).select(spec.headerCols).eq('id', id).maybeSingle());
  if (!header) return null;
  const h = header as unknown as Record<string, unknown>;
  const items = await readOrThrow(spec.itemTable,
    inAcLineOrder(sb.from(spec.itemTable).select(spec.itemCols).eq(spec.itemFk, id)));
  const lines = ((items ?? []) as unknown as Record<string, unknown>[]).map(spec.line);
  const docNo = spec.docNoOf(h);
  return {
    docNo,
    linkedAcDocNo: (h.linked_ac_docno as string | null) ?? null,
    photos: undefined as AcOutboxPayload['photos'],
    self: { table: spec.table, keyCol: 'id', key: id } as AcDocRef,
    create: null as (() => Record<string, unknown>) | null,
    edit: () => composeEdit(docType, String(h.linked_ac_docno ?? docNo),
      downstreamEditHeader(docType, h), lines,
      newLineIds?.length ? { newLineIds: new Set(newLineIds) } : {}, retired),
  };
}

async function composeSoState(sb: Sb, docNo: string, retired: AcRetiredLine[] = [], newLineIds?: string[], touchedFields: readonly string[] = [], rebuild = false) {
  const header = await readOrThrow('mfg_sales_orders header',
    sb.from('mfg_sales_orders').select(SO_HEADER_COLS).eq('doc_no', docNo).maybeSingle());
  if (!header) return null;
  const items = await readOrThrow('mfg_sales_order_items',
    inAcLineOrder(sb.from('mfg_sales_order_items').select(SO_ITEM_COLS).eq('doc_no', docNo)));
  const soRows = (items ?? []) as Record<string, unknown>[];
  const lines = await withLocations(sb, soRows, soRows.map(soLine));
  const h = header as Record<string, unknown>;
  const bindings = await bindingsFor(sb, (h.company_id as number | null) ?? null, lines.map((l) => l.item_code));
  const [salespersonName, outstandingSen, erpPaymentRefs, poRaised] = await Promise.all([
    readSalespersonName(sb, h.salesperson_id), readSoOutstandingSen(sb, h),
    readSoPaymentRefs(sb, docNo), poRaisedFromSo(sb, docNo)]);
  const paymentRefs = erpOwnsPaymentText(h.linked_ac_docno) ? erpPaymentRefs : [];
  return {
    docNo,
    linkedAcDocNo: (h.linked_ac_docno as string | null) ?? null,
    photos: photosOf(soRows),
    self: { table: 'mfg_sales_orders', keyCol: 'doc_no', key: docNo } as AcDocRef,
    create: () => composeCreateSo(header as never, lines, salespersonName, outstandingSen, paymentRefs, { bindings }) as unknown as Record<string, unknown>,
    edit: () => composeEdit(
      'SO', String(h.linked_ac_docno ?? docNo),
      soEditHeader(h, salespersonName, lines, outstandingSen, paymentRefs, touchedFields), lines,
      { bindings,
        ...(newLineIds?.length ? { newLineIds: new Set(newLineIds) } : {}), ...(poRaised ? { rebuildBlocked: 'A PO was raised from this SO.' } : {}), ...(rebuild ? { rebuild: true } : {}) },
      retired,
    ),
  };
}

async function composePoState(sb: Sb, poId: string, retired: AcRetiredLine[] = [], newLineIds?: string[], rebuild = false) {
  const header = await readPoHeader(sb, poId);
  if (!header) return null;
  const items = await readOrThrow('purchase_order_items',
    inAcLineOrder(sb.from('purchase_order_items').select(PO_ITEM_COLS).eq('purchase_order_id', poId)));
  const poRows = (items ?? []) as Record<string, unknown>[];
  const lines = await withLocations(sb, poRows, poRows.map(soLine));
  /* A line this request just ADDED inherits the purchase order's own warehouse
     when it has none of its own. Done HERE, on the line, rather than as an
     option on composeEdit: an EXISTING line with no location must keep omitting
     the key so the account book keeps the value it owns, and only this composer
     knows which lines are new. AutoCount refuses a detail whose Location is not
     in dbo.Location, and it saves the document in one call. */
  const newIds = new Set(newLineIds ?? []);
  if (newIds.size && header.purchase_location) {
    for (const l of lines) if (!l.location && l.id && newIds.has(l.id)) l.location = header.purchase_location;
  }
  const poBindings = await bindingsFor(sb, header.company_id ?? null, lines.map((l) => l.item_code), header.supplier_id);
  return {
    docNo: header.po_number || poId,
    linkedAcDocNo: header.linked_ac_docno,
    photos: photosOf(poRows),
    self: { table: 'purchase_orders', keyCol: 'id', key: poId } as AcDocRef,
    create: () => composeCreatePo(header, lines, { bindings: poBindings }) as unknown as Record<string, unknown>,
    edit: () => composeEdit('PO', String(header.linked_ac_docno ?? header.po_number), poEditHeader(header), lines, {
      supplierCode: header.creditor_code,
      bindings: poBindings,
      ...(newLineIds && newLineIds.length ? { newLineIds: new Set(newLineIds) } : {}), ...(rebuild ? { rebuild: true } : {}),
    }, retired),
  };
}

export async function bindingsFor(
  sb: Sb,
  companyId: number | null | undefined,
  codes: string[],
  supplierId?: string | null,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const raw = codes.map((c) => (c ?? '').trim()).filter(Boolean);
  const sofaBases = raw
    .map((c) => splitSofaCode(c))
    .filter((s): s is { model: string; compartment: string } => s != null)
    .map((s) => `${s.model}-1S`);
  const wanted = [...new Set([...raw, ...sofaBases])];
  if (!wanted.length) return out;
  const rows = await readOrThrow('supplier_material_bindings', readMfgProductBindings<Record<string, unknown>>(sb, {
    codes: wanted,
    companyId,
    select: 'item_code, supplier_id, supplier_sku, ac_item_code, is_main_supplier',
  }));
  const bySupplier = new Map<string, string>();
  for (const r of (rows ?? []) as Array<Record<string, unknown>>) {
    const code = String(r.item_code ?? '').trim().toUpperCase();
    const acCode = typeof r.ac_item_code === 'string' ? r.ac_item_code.trim() : '';
    const sku = acCode || (typeof r.supplier_sku === 'string' ? r.supplier_sku.trim() : '');
    if (!code || !sku) continue;
    if (supplierId && String(r.supplier_id ?? '') === supplierId && !bySupplier.has(code)) {
      bySupplier.set(code, sku);
    }
    if (!out.has(code)) out.set(code, sku);
  }
  for (const [code, sku] of bySupplier) out.set(code, sku);
  return out;
}

export { mastersOf };

async function acDocNoOf(sb: Sb, ref: AcDocRef): Promise<string | null> {
  const { data } = await sb.from(ref.table)
    .select('linked_ac_docno').eq(ref.keyCol, ref.key).maybeSingle();
  return (data as { linked_ac_docno?: string | null } | null)?.linked_ac_docno ?? null;
}

export interface AcHostBuild { host_built_at: string | null; host_mvid: string | null }

export async function readHostBuild(
  env: Env,
  fetchImpl: typeof fetch = fetch,
): Promise<AcHostBuild | null> {
  try {
    const res = await callAcService(env, 'health', {}, fetchImpl);
    if (!res.ok) return null;
    const b = res.body as { builtAt?: unknown; mvid?: unknown } | null;
    if (!b) return null;
    const at = typeof b.builtAt === 'string' && b.builtAt ? b.builtAt : null;
    const id = typeof b.mvid === 'string' && b.mvid ? b.mvid : null;
    return { host_built_at: at, host_mvid: id };
  } catch {
    return null;
  }
}

function photosOf(rows: Record<string, unknown>[]): AcOutboxPayload['photos'] {
  const out: NonNullable<AcOutboxPayload['photos']> = [];
  for (const r of rows) {
    if (r.cancelled === true) continue;
    const n = r.linked_ac_dtlkey == null ? NaN : Number(r.linked_ac_dtlkey);
    if (!Number.isFinite(n) || n <= 0) continue;
    const raw = r.photo_urls;
    const keys = Array.isArray(raw)
      ? raw.filter((k): k is string => typeof k === 'string' && !!k.trim())
      : [];
    if (keys.length) out.push({ dtlKey: n, keys });
  }
  return out.length ? out : undefined;
}

async function mark(sb: Sb, id: string, patch: Record<string, unknown>): Promise<void> {
  await sb.from('autocount_outbox')
    .update({ ...patch, claimed_at: null, updated_at: new Date().toISOString() })
    .eq('id', id);
}

export type DispatchOutcome = 'sent' | 'failed' | 'retry' | 'waiting';

export async function dispatchOne(
  env: Env,
  sb: Sb,
  row: AcOutboxRow,
  fetchImpl: typeof fetch = fetch,
  hostBuild: AcHostBuild | null = null,
): Promise<DispatchOutcome> {
  const payload = (row.payload ?? { body: {} }) as AcOutboxPayload;
  const body: Record<string, unknown> = { ...(payload.body ?? {}) };
  const stamp = hostBuild ?? {};

  if (payload.fromDoc) {
    const from = await acDocNoOf(sb, payload.fromDoc);
    if (!from) {
      await mark(sb, row.id, { last_error: 'waiting: parent has no AutoCount document yet' });
      return 'waiting';
    }
    body.FromDocNo = from;
  }
  if (payload.fromDocs?.length) {
    const froms: string[] = [];
    for (const ref of payload.fromDocs) {
      const no = await acDocNoOf(sb, ref);
      if (!no) {
        await mark(sb, row.id, {
          last_error: `waiting: ${froms.length} of ${payload.fromDocs.length} source document(s) have an AutoCount counterpart, the rest do not yet`,
        });
        return 'waiting';
      }
      froms.push(no);
    }
    body.FromDocNos = froms;
  }
  if (payload.selfDoc) {
    const self = await acDocNoOf(sb, payload.selfDoc);
    if (!self) {
      await mark(sb, row.id, { last_error: 'waiting: this document has no AutoCount counterpart yet' });
      return 'waiting';
    }
    body.DocNo = self;
  }

  if (row.op === 'so_to_po' && !body.CreditorCode && payload.writeback?.table === 'purchase_orders') {
    try {
      const po = await readPoHeader(sb, String(payload.writeback.key));
      if (po?.creditor_code) {
        body.CreditorCode = po.creditor_code;
        if (po.creditor_name) body.CreditorName = po.creditor_name;
      }
    } catch (e) {
      console.error('so_to_po: creditor backfill failed:', e instanceof Error ? e.message : String(e));
    }
  }
  if (row.op === 'so_to_po' && !body.DocNo && row.doc_no) body.DocNo = row.doc_no;

  await backfillSoToPoKeys(sb, row.op, body, payload.writeback);

  /* THE CUSTOMER ON A SALES CONVERSION — the replay problem a third time, and
     the one that was costing documents. HC-DO-2608-003 failed with the
     contentless "Invalid transfer item." and five invoices waited behind it;
     AcSyncService.cs:988 names the cause, a target with no DebtorCode, which
     AddPartialTransferDetail reports as an invalid ITEM and not as a missing
     account. enqueueConvert has supplied it since #2340 and the drain replays,
     so every row queued before that line still goes out bare.
     Cheapest of the three and the only one that cannot fail: the purchase twins
     read a document to learn the account, the debtor is a constant here. The
     guard leaves a row composed after #2340 exactly as it was stored. */
  if ((SALES_CONVERSION as ReadonlySet<string>).has(row.op) && !body.DebtorCode) body.DebtorCode = AC_DEBTOR_CODE;

  const creditorSource = payload.fromDoc ?? payload.fromDocs?.[0];
  if (PURCHASE_CONVERSION.has(row.op) && !body.CreditorCode && creditorSource) {
    const creditor = await readConvertCreditor(sb, creditorSource);
    if (creditor) Object.assign(body, creditor);
  }

  const photoNote = row.op === 'edit' && payload.photos?.length
    ? await attachPhotos(env, body, payload.photos, `${row.doc_type} ${row.doc_no}`)
    : null;

  const attempts = (row.attempts ?? 0) + 1;

  if (row.op === 'create_so' || row.op === 'create_po' || row.op === 'edit') {
    const masters = mastersOf(body);
    if (masters) {
      const ensured = await callAcService(env, 'ensure_masters', masters, fetchImpl);
      /* THE DOCUMENT STILL GOES. A creditor code the book resolves to a DIFFERENT
         company is an accounting error, not a technical one — the ERP holds a
         trading name where the book holds the registered one on many suppliers,
         so refusing here would block legitimate purchasing every day. Reported,
         and reported BEFORE the ok check, because a payload can name several
         masters and fail on an unrelated one; the finding must not be lost with
         the call. `mismatches` is empty when the host runs a build older than
         the comparison, which is "not reported", not "compared and agreed" —
         GET /health's builtAt says which build answered. */
      for (const m of ensured.mismatches) {
        console.warn(`MISMATCH ${m.master} erp=${m.erp} book=${m.book} — ${row.doc_type} ${row.doc_no} sent anyway`);
      }
      if (!ensured.ok) {
        await mark(sb, row.id, {
          ...stamp,
          attempts,
          last_error: `masters not opened, document not sent: ${ensured.error ?? 'unknown'}`,
          ...(ensured.retryable && attempts < MAX_ATTEMPTS ? {} : { status: 'failed' }),
        });
        return ensured.retryable && attempts < MAX_ATTEMPTS ? 'retry' : 'failed';
      }
    }
  }

  const result = await callAcService(env, row.op, body, fetchImpl);

  if (result.ok) {
    const identityGap = await lineIdentityGap(sb, row, payload, result.lines, body);

    await mark(sb, row.id, {
      ...stamp,
      status: 'sent',
      attempts,
      last_error: [identityGap, photoNote].filter(Boolean).join(' | ') || null,
      ac_doc_no: result.docNo,
      sent_at: new Date().toISOString(),
    });
    if (payload.writeback && result.docNo) {
      await sb.from(payload.writeback.table)
        .update({ linked_ac_docno: result.docNo })
        .eq(payload.writeback.keyCol, payload.writeback.key);
    }
    if (row.op === 'edit') {
      const target = newLineTargetOf(row.doc_type, payload);
      if (target) await persistNewLineKeys(sb, row, target, result.lines);
    }
    await resendHeldEdits(sb, { ...row, doc_type: row.doc_type as AcDocType }, (o) => enqueueEdit(sb, o));
    await queueSoPoDocNos(sb, row, (i) => enqueueAcOp(sb, i));  // PO Doc No. of the source orders - docs/bugs/0926
    return 'sent';
  }

  /* A KEYED EDIT THE BOOK REFUSED AS LINE-NOT-FOUND never succeeds on retry: the
     drain replays the stored payload and it still names the same key. Decide it
     now instead of burning six attempts. When the ERP has RE-KEYED the line (a
     Rebuild), compose the document as it now stands, once, and fold this row as
     Replaced; when the ERP STILL carries the key, the account book lost the line
     and it is left failing for a person to see. docs/bugs/0941. */
  if (row.op === 'edit' && isStaleKeyRefusal(result.error)) {
    const outcome = await recomposeStaleKeyedEdit(
      sb,
      { id: row.id, company_id: row.company_id, doc_type: row.doc_type as AcDocType,
        doc_no: row.doc_no, doc_id: row.doc_id, op: row.op, last_error: result.error ?? null },
      (o) => enqueueEdit(sb, o),
      (docType, docNo, docId) => liveLineKeys(sb, docType, docNo, docId),
    );
    if (outcome.kind !== 'none') {
      await mark(sb, row.id, {
        ...stamp,
        attempts,
        status: 'failed',
        last_error: (outcome.kind === 'queued' ? staleKeyReplacedNote(outcome.key) : '') + (result.error ?? ''),
      });
      return 'failed';
    }
  }

  const giveUp = !result.retryable || attempts >= MAX_ATTEMPTS;
  await mark(sb, row.id, {
    ...stamp,
    status: giveUp ? 'failed' : 'pending',
    attempts,
    last_error: giveUp && result.retryable
      ? `Gave up after ${attempts} attempts. Last error: ${result.error}`
      : result.error,
  });
  return giveUp ? 'failed' : 'retry';
}

export interface DrainSummary {
  skipped?: string;
  processed: number;
  sent: number;
  failed: number;
  retried: number;
  waiting: number;
}

export async function drainAutoCountOutbox(
  env: Env,
  limit = DRAIN_BATCH,
  fetchImpl: typeof fetch = fetch,
): Promise<DrainSummary> {
  const zero = { processed: 0, sent: 0, failed: 0, retried: 0, waiting: 0 };
  if (isAutoCountSyncDisabled(env)) return { skipped: 'autocount_disabled', ...zero };
  if (!acServiceConfig(env)) return { skipped: 'ac_service_not_configured', ...zero };

  const sb = getSupabaseService(env);
  await releaseExpiredClaims(sb);
  const { data, error } = await sb.from('autocount_outbox')
    .select('id, company_id, op, doc_type, doc_no, doc_id, payload, status, attempts, dedupe_key')
    .eq('status', 'pending')
    .lt('attempts', MAX_ATTEMPTS)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (error || !data) return { skipped: error ? 'query_failed' : undefined, ...zero };

  const hostBuild = data.length ? await readHostBuild(env, fetchImpl) : null;

  const summary = { ...zero };
  for (const raw of data as AcOutboxRow[]) {
    /* Re-checked per row, not once per sweep: the flag is per COMPANY, and it
       may be turned off mid-sweep. Off leaves the row pending — it is not a
       failure, and the work must survive to be drained when it is on again. */
    if (!(await isWritebackEnabled(sb, raw.company_id))) continue;
    if (!(await claimOutboxRow(sb, raw.id))) {
      console.warn(`[ac-writeback] ${raw.doc_type} ${raw.doc_no} already being sent — left for the holder`);
      continue;
    }
    summary.processed += 1;
    const outcome = await dispatchOne(env, sb, raw, fetchImpl, hostBuild);
    if (outcome === 'sent') summary.sent += 1;
    else if (outcome === 'failed') summary.failed += 1;
    else if (outcome === 'waiting') summary.waiting += 1;
    else summary.retried += 1;
  }
  return summary;
}
