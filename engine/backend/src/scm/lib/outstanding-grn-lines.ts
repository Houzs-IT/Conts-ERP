import { chunkIn } from './paginate-all';
import { pageWithTruncation } from './outstanding-po-lines';
import { normalizeCurrency, normalizeExchangeRate } from './fx';

type NoteRow = {
  id: string; grn_number: string; received_at: string; supplier_id: string;
  purchase_order_id: string | null;
  currency: string | null; exchange_rate: string | number | null;
  supplier: { code: string; name: string } | null;
  purchase_order: { po_number: string } | null;
};

type LineRow = {
  id: string; grn_id: string; material_kind: string; item_code: string;
  material_name: string; item_group: string | null; description: string | null;
  qty_accepted: number | null; qty_rejected: number | null;
  invoiced_qty: number | null; returned_qty: number | null;
  unit_price_sen: number; variants: unknown; created_at: string | null;
};

const NOTE_SELECT = `
      id, grn_number, received_at, supplier_id, purchase_order_id, currency, exchange_rate,
      supplier:suppliers ( code, name ),
      purchase_order:purchase_orders ( po_number )
    `;

const LINE_SELECT = `
      id, grn_id, material_kind, item_code, material_name, item_group,
      description, qty_accepted, qty_rejected, invoiced_qty, returned_qty, unit_price_sen, variants, created_at
    `;

export const remainingToBill = (r: {
  qty_accepted: number | null; invoiced_qty: number | null; returned_qty: number | null;
}): number => (r.qty_accepted ?? 0) - (r.invoiced_qty ?? 0) - (r.returned_qty ?? 0);

export type OutstandingGrnItem = {
  grnItemId: string; grnId: string; grnDocNo: string; receivedAt: string;
  supplierId: string; supplierCode: string; supplierName: string;
  purchaseOrderId: string | null; poDocNo: string | null;
  itemCode: string; description: string; itemGroup: string;
  qtyAccepted: number | null; invoicedQty: number; remaining: number;
  unitPriceSen: number; variants: unknown;
  currency: string; exchangeRate: number;
};

/**
 * The whole read: outstanding notes, their headers, their lines, filtered and
 * shaped for the picker.
 *
 * `scopeQuery` is the CALLER's company predicate (`scopeToCompany(q, c)`),
 * handed in so this module has no `Context` and cannot be where a scope goes
 * missing. It is applied to all three reads. The SCM client is service-role and
 * bypasses RLS, so that predicate is the tenant boundary (CLAUDE.md). On the
 * lines it also matches the create path, which refuses a goods-receipt line
 * whose OWN company_id is not the active company's (`assertSourceLinesInCompany`
 * over `grn_items`) — so the picker offers nothing the create would refuse.
 *
 * `truncated` is true when the note-id read hit its ceiling
 * (`OUTSTANDING_MAX_PAGES` x `OUTSTANDING_PAGE` notes). That bounds a runaway,
 * not a business limit, and when it is reached the caller is TOLD.
 */
export async function loadOutstandingGrnLines(args: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped supabase-js client this tree passes around
  sb: any;
  scopeQuery: <Q>(q: Q) => Q;
  noteIds?: string[];
}): Promise<{ error: string } | { error: null; items: OutstandingGrnItem[]; truncated: boolean }> {
  const { sb, scopeQuery } = args;

  const ids = args.noteIds
    ? { data: args.noteIds.map((id) => ({ id })), error: null, truncated: false }
    : await pageWithTruncation<{ id: string }>((from, to) =>
      scopeQuery(sb.from('v_grn_outstanding').select('id').eq('status', 'POSTED').eq('is_outstanding', true))
        .order('id').range(from, to));
  if (ids.error) return { error: ids.error.message };
  const noteIds = (ids.data ?? []).map((r) => r.id);
  if (noteIds.length === 0) return { error: null, items: [], truncated: ids.truncated };

  /* The status and the hold marker are asked of the ROW, not trusted from the
     view: the view carries no hold, and a note can change between two reads. */
  const notes = await chunkIn<NoteRow>(noteIds, (batch, from, to) =>
    scopeQuery(sb.from('grns').select(NOTE_SELECT).in('id', batch))
      .eq('status', 'POSTED').eq('on_hold', false)
      .order('id').range(from, to));
  if (notes.error) return { error: notes.error.message };
  const noteById = new Map(notes.data.map((n) => [n.id, n]));
  if (noteById.size === 0) return { error: null, items: [], truncated: ids.truncated };

  const lines = await chunkIn<LineRow>([...noteById.keys()], (batch, from, to) =>
    scopeQuery(sb.from('grn_items').select(LINE_SELECT).in('grn_id', batch))
      .order('id').range(from, to));
  if (lines.error) return { error: lines.error.message };

  const items = lines.data
    .filter((r) => noteById.has(r.grn_id) && remainingToBill(r) > 0)
    .sort((a, b) => compareForPicker(noteById.get(a.grn_id)!, a, noteById.get(b.grn_id)!, b))
    .map((r) => toItem(noteById.get(r.grn_id)!, r));

  return { error: null, items, truncated: ids.truncated };
}

function compareForPicker(na: NoteRow, a: LineRow, nb: NoteRow, b: LineRow): number {
  if (na.received_at !== nb.received_at) return String(nb.received_at).localeCompare(String(na.received_at));
  if (na.grn_number !== nb.grn_number) return String(nb.grn_number).localeCompare(String(na.grn_number));
  if (a.created_at !== b.created_at) return String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''));
  return a.id.localeCompare(b.id);
}

function toItem(h: NoteRow, r: LineRow): OutstandingGrnItem {
  const currency = normalizeCurrency(h.currency);
  return {
    grnItemId:       r.id,
    grnId:           r.grn_id,
    grnDocNo:        h.grn_number,
    receivedAt:      h.received_at,
    supplierId:      h.supplier_id,
    supplierCode:    h.supplier?.code ?? '',
    supplierName:    h.supplier?.name ?? '',
    purchaseOrderId: h.purchase_order_id,
    poDocNo:         h.purchase_order?.po_number ?? null,
    itemCode:        r.item_code,
    description:     r.description ?? r.material_name,
    itemGroup:       r.item_group ?? '',
    qtyAccepted:     r.qty_accepted,
    invoicedQty:     r.invoiced_qty ?? 0,
    remaining:       remainingToBill(r),
    unitPriceSen:    r.unit_price_sen,
    variants:        r.variants,
    currency,
    exchangeRate:    normalizeExchangeRate(h.exchange_rate, currency),
  };
}
