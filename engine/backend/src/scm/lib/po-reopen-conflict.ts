import { scopeToCompanyId } from './companyScope';
import { chunkIn } from './paginate-all';

/* Reopening a cancelled PO puts its Sales Order links back to work. While it was cancelled those lines could be bought on
   another PO; reopening then makes two live POs buy the same goods. Two POs that each buy PART of a line are fine here, so
   the reopen is refused only when they together order more than the line asks for. */

const NOT_LIVE = new Set(['CANCELLED', 'DRAFT']);

export type PoReopenConflict = { soDocNo: string | null; itemCode: string | null; otherPoNumber: string | null };

type PoLine = { id: string; so_item_id: string | null; qty: number | null; purchase_order_id: string; po: { po_number: string | null; status: string | null } | null };
type Slice = { purchase_order_item_id: string; so_item_id: string | null; qty: number | null };
type SoLine = { id: string; doc_no: string | null; item_code: string | null; qty: number | null };

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the untyped supabase-js client this tree passes around
type Sb = any;

async function rowsIn<T>(sb: Sb, companyId: number, table: string, columns: string, key: string, ids: readonly string[]): Promise<T[]> {
  if (ids.length === 0) return [];
  const { data, error } = await chunkIn<T>([...ids], (batch, from, to) =>
    scopeToCompanyId(sb.from(table).select(columns), companyId).in(key, batch).order('id').range(from, to));
  if (error) throw new Error(`${table} read failed: ${error.message}`);
  return data;
}

const LINE = 'id, so_item_id, qty, purchase_order_id, po:purchase_orders!inner(po_number, status)';
const SLICE = 'purchase_order_item_id, so_item_id, qty';

/** The Sales Order lines a PO line buys for: its slices when it was split, otherwise its own link with its whole qty. */
function boughtFor(line: PoLine, slices: readonly Slice[]): Array<{ soItemId: string; qty: number }> {
  const own = slices.filter((s) => s.purchase_order_item_id === line.id);
  const parts = own.length > 0 ? own : [line];
  return parts.flatMap((p) => (p.so_item_id ? [{ soItemId: p.so_item_id, qty: Number(p.qty ?? 0) }] : []));
}

/** The first Sales Order line this PO would buy again, or null. Throws on a failed read, so nothing is reopened blind. */
export async function findPoReopenConflict(sb: Sb, companyId: number, poId: string): Promise<PoReopenConflict | null> {
  const ownLines = await rowsIn<PoLine>(sb, companyId, 'purchase_order_items', LINE, 'purchase_order_id', [poId]);
  const ownSlices = await rowsIn<Slice>(sb, companyId, 'purchase_order_item_allocations', SLICE, 'purchase_order_item_id', ownLines.map((l) => l.id));
  const ordered = new Map<string, number>();
  for (const b of ownLines.flatMap((l) => boughtFor(l, ownSlices))) ordered.set(b.soItemId, (ordered.get(b.soItemId) ?? 0) + b.qty);
  if (ordered.size === 0) return null;
  const soIds = [...ordered.keys()];

  const linked = await rowsIn<PoLine>(sb, companyId, 'purchase_order_items', LINE, 'so_item_id', soIds);
  const slicedFor = await rowsIn<Slice>(sb, companyId, 'purchase_order_item_allocations', SLICE, 'so_item_id', soIds);
  const seen = new Set(linked.map((l) => l.id));
  const bySlice = await rowsIn<PoLine>(sb, companyId, 'purchase_order_items', LINE, 'id',
    [...new Set(slicedFor.map((s) => s.purchase_order_item_id))].filter((id) => !seen.has(id)));
  const others = [...linked, ...bySlice]
    .filter((l) => l.purchase_order_id !== poId && !NOT_LIVE.has(String(l.po?.status ?? '').toUpperCase()));
  const otherSlices = await rowsIn<Slice>(sb, companyId, 'purchase_order_item_allocations', SLICE, 'purchase_order_item_id', others.map((l) => l.id));

  const elsewhere = new Map<string, { qty: number; poNumber: string | null }>();
  for (const l of others) {
    for (const b of boughtFor(l, otherSlices)) {
      if (!ordered.has(b.soItemId) || b.qty <= 0) continue;
      const cur = elsewhere.get(b.soItemId);
      elsewhere.set(b.soItemId, { qty: (cur?.qty ?? 0) + b.qty, poNumber: cur?.poNumber ?? l.po?.po_number ?? null });
    }
  }
  const soLines = await rowsIn<SoLine>(sb, companyId, 'mfg_sales_order_items', 'id, doc_no, item_code, qty', 'id', [...elsewhere.keys()]);
  for (const so of soLines) {
    const other = elsewhere.get(so.id);
    if (!other || other.qty + (ordered.get(so.id) ?? 0) <= Number(so.qty ?? 0)) continue;
    return { soDocNo: so.doc_no, itemCode: so.item_code, otherPoNumber: other.poNumber };
  }
  return null;
}

export function poReopenConflictBody(c: PoReopenConflict) {
  const line = [c.soDocNo, c.itemCode].filter(Boolean).join(' ');
  return {
    error: 'so_line_on_other_po',
    message: `Cannot reopen: ${line} is already bought on ${c.otherPoNumber ?? 'another purchase order'}. Take it off that order first, or raise a new purchase order.`,
    ...c,
  };
}
