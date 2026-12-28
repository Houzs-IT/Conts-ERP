import { isDocumentHeld } from './document-hold';
import { soCanRaiseDo } from '../shared/so-deliverable-states';

export type BlockedSo = { docNo: string; status: string; onHold: boolean };

type SoStateRow = { doc_no: string; status: string | null; on_hold: boolean | null };

/** The one read all three SO gates make. `on_hold` is in the projection here so
 *  neither caller can forget it.
 *
 *  THE ERROR IS BOUND, and both gates FAIL CLOSED on it. supabase-js does not
 *  throw, so `const { data } = await …` cannot tell "the query failed" from
 *  "there are no such orders" — and here the two answers are opposite: an
 *  unreadable read would return no rows, every gate would find no offender, and
 *  a five-second database blip would authorise a delivery, a purchase order or
 *  a receipt against an order nobody could check. That is the exact shape
 *  check-swallowed-reads.mjs exists for, and it caught this one when the gates
 *  moved here (the discarded error came with them from the route files).
 *
 *  Note the asymmetry, because it is deliberate: an unreadable STATUS on a row
 *  we DID read falls through and is allowed — never over-block on a legacy
 *  row — but a read that did not happen at all authorises nothing. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped supabase-js client this tree passes around
async function readSoStates(
  sb: any,
  soDocNos: Array<string | null | undefined>,
): Promise<{ rows: SoStateRow[]; error: string | null }> {
  const docNos = [...new Set(soDocNos.filter((d): d is string => !!d))];
  if (docNos.length === 0) return { rows: [], error: null };
  const { data, error } = await sb.from('mfg_sales_orders').select('doc_no, status, on_hold').in('doc_no', docNos);
  if (error) return { rows: [], error: error.message ?? 'unknown' };
  return { rows: (data ?? []) as SoStateRow[], error: null };
}

const unreadable = (docNos: Array<string | null | undefined>, why: string): BlockedSo => ({
  docNo: docNos.find((d): d is string => !!d) ?? '(unknown)',
  status: `UNREADABLE (${why})`,
  onHold: false,
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see readSoStates
export async function firstUndeliverableSo(sb: any, soDocNos: Array<string | null | undefined>): Promise<BlockedSo | null> {
  const read = await readSoStates(sb, soDocNos);
  if (read.error) return unreadable(soDocNos, read.error);
  for (const r of read.rows) {
    const st = (r.status ?? '').toUpperCase();
    if (!soCanRaiseDo(st, r.on_hold ?? null)) return { docNo: r.doc_no, status: st, onHold: isDocumentHeld(r) };
  }
  return null;
}

/* Owner ruling: PO and MRP are built ONLY from a CONFIRMED Sales Order. A PO
   line sourced from an SO is allowed only when that SO's status is NOT in the
   deny-list below (i.e. CONFIRMED or beyond). New SOs are CONFIRMED on insert
   (only asDraft lands DRAFT), so the normal flow is unaffected. A purely manual
   PO line (no SO link) skips this entirely — a PO can be raised with no SO.
   Deny-list (not allow-list) so any legitimate forward status stays orderable.
   This is the SAME threshold the DO side uses (SO_UNDELIVERABLE_STATUSES) —
   a paused order should not be ordered until it is taken off hold.

   CLOSED joined both sets on 2026-08-22, and one reason covers both: closing a
   sales order means the REMAINDER IS NOT COMING, so nothing more ships against
   it and nothing more is bought for it. The two sets are held equal by
   tests/duplicatedDecisionPins.test.ts PIN 2 — a threshold one write path
   enforces and the other does not is a document type that can be built from an
   order the other refuses. THE PURCHASE ORDER'S OWN `CLOSED` is a different
   question and is not built; this set is about the SALES order a PO line is
   sourced from. */
export const SO_UNORDERABLE_STATUSES = new Set(['DRAFT', 'CANCELLED', 'ON_HOLD', 'CLOSED']);

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see readSoStates
export async function firstUnorderableSo(sb: any, soDocNos: Array<string | null | undefined>): Promise<BlockedSo | null> {
  const read = await readSoStates(sb, soDocNos);
  if (read.error) return unreadable(soDocNos, read.error);
  for (const r of read.rows) {
    const st = (r.status ?? '').toUpperCase();
    const held = isDocumentHeld(r);
    if (held || SO_UNORDERABLE_STATUSES.has(st)) return { docNo: r.doc_no, status: st, onHold: held };
  }
  return null;
}

const refusalLabel = (o: BlockedSo, draftWords: string): string =>
  o.status.startsWith('UNREADABLE') ? 'could not be read just now, so this was refused rather than guessed'
  : o.onHold ? 'is on hold'
  : o.status === 'DRAFT' ? draftWords
  : o.status === 'CANCELLED' ? 'has been cancelled'
  : o.status === 'ON_HOLD' ? 'is on hold'
  : `is ${o.status.toLowerCase()}`;

const firstHeld = (rows: readonly SoStateRow[]): BlockedSo | null => {
  const held = rows.find((r) => isDocumentHeld(r));
  return held ? { docNo: held.doc_no, status: (held.status ?? '').toUpperCase(), onHold: true } : null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see readSoStates
export async function firstHeldSo(sb: any, soDocNos: Array<string | null | undefined>): Promise<BlockedSo | null> {
  const read = await readSoStates(sb, soDocNos);
  return read.error ? unreadable(soDocNos, read.error) : firstHeld(read.rows);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- see readSoStates
export async function heldSoBehindLines(sb: any, table: 'delivery_order_items' | 'production_order_items', parentColumn: string, parentId: string): Promise<BlockedSo | null> {
  const { data, error } = await sb.from(table).select('line:mfg_sales_order_items!so_item_id (so:mfg_sales_orders (doc_no, status, on_hold))').eq(parentColumn, parentId).not('so_item_id', 'is', null);
  if (error) return unreadable(['behind this document'], error.message ?? 'unknown');
  return firstHeld(((data ?? []) as Array<{ line: { so: SoStateRow | null } | null }>).flatMap((l) => (l.line?.so ? [l.line.so] : [])));
}

export function soOnHoldResponse(offender: BlockedSo) {
  const label = refusalLabel(offender, 'is on hold');
  return { error: 'so_on_hold', message: `Sales Order ${offender.docNo} ${label}. ${offender.onHold ? 'Take it off hold first.' : 'Try again.'}`, soDocNo: offender.docNo };
}

export function soNotDeliverableResponse(offender: BlockedSo) {
  return {
    error: 'so_not_deliverable',
    message: `Sales Order ${offender.docNo} ${refusalLabel(offender, 'is still a draft')}, so a Delivery Order cannot be created from it. Confirm the Sales Order first.`,
    soDocNo: offender.docNo,
    soStatus: offender.status,
  };
}

export function soNotOrderableResponse(offender: BlockedSo) {
  return {
    error: 'so_not_orderable',
    message: `This sales order (${offender.docNo}) ${refusalLabel(offender, 'is not confirmed yet')} — a purchase order can only be raised from a confirmed order.`,
    soDocNo: offender.docNo,
    soStatus: offender.status,
  };
}

export const RECEIVABLE_PO_STATUSES = ['SUBMITTED', 'PARTIALLY_RECEIVED'] as const;

export const isReceivablePo = (po: { status?: string | null; on_hold?: boolean | null } | null): boolean =>
  !isDocumentHeld(po) && (RECEIVABLE_PO_STATUSES as readonly string[]).includes(po?.status ?? '');

/**
 * May a Purchase Invoice be raised from this GRN? Returns the refusal, or null.
 *
 * BOTH REASONS IN ONE PLACE, and they were two until mig 0324. Migration 0319
 * said the hold half came for free because the billable read is
 * `.eq('status','POSTED')`; a held GRN now reads POSTED, so it has to be asked
 * separately — and asking it separately at each call site is how one of them
 * ends up not asking. Both create paths (`from-grn-items` per pick, `from-grn`
 * per document) call this, and the picker's own read carries
 * `.eq('on_hold', false)` so it cannot offer what these refuse.
 *
 * THE HOLD IS TESTED FIRST: a held GRN is POSTED, so `grn_not_posted` would be
 * a true sentence about the wrong thing.
 */
export function grnNotBillableRefusal(
  grn: { status?: string | null; on_hold?: boolean | null } | null,
  extra: Record<string, unknown> = {},
): { error: string; message?: string; status?: string | null } | null {
  if (isDocumentHeld(grn)) {
    return { error: 'grn_on_hold', message: 'That goods received note is on hold. Take it off hold before invoicing it.', ...extra };
  }
  if (grn?.status !== 'POSTED') return { error: 'grn_not_posted', status: grn?.status ?? null, ...extra };
  return null;
}
