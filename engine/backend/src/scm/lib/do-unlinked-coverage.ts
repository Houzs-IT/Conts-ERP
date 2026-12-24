import { doCountsAsDelivered } from '../shared/do-shipped-states';
import { chunkIn, paginateAll } from './paginate-all';
import { readFailureError } from './read-failure';
import { measureStep, type StepTimer } from './step-timer';

const normCode = (code: string | null | undefined): string => String(code ?? '').trim().toUpperCase();

export type CoverageSoLine = { id: string; docNo: string; itemCode: string | null; qty: number };
export type UnlinkedDoLine = { id: string; docNo: string; itemCode: string | null; qty: number };
export type AttributedDelivery = { doLineId: string; soItemId: string; qty: number };

export function attributeUnlinkedDoLines(
  soLines: CoverageSoLine[],
  linkedDeliveredBySoItem: Map<string, number>,
  unlinked: UnlinkedDoLine[],
): AttributedDelivery[] {
  if (unlinked.length === 0) return [];

  const bucket = (docNo: string, itemCode: string | null) => `${docNo}::${normCode(itemCode)}`;
  const openBySlot = new Map<string, Array<{ id: string; open: number }>>();
  for (const s of soLines) {
    const already = linkedDeliveredBySoItem.get(s.id) ?? 0;
    const open = Number(s.qty ?? 0) - Math.max(0, already);
    if (!(open > 0)) continue;
    const key = bucket(s.docNo, s.itemCode);
    const arr = openBySlot.get(key) ?? [];
    arr.push({ id: s.id, open });
    openBySlot.set(key, arr);
  }
  if (openBySlot.size === 0) return [];

  const out: AttributedDelivery[] = [];
  for (const d of unlinked) {
    let left = Number(d.qty ?? 0);
    if (!(left > 0)) continue;
    const slot = openBySlot.get(bucket(d.docNo, d.itemCode));
    if (!slot) continue;

    for (const line of slot) {
      if (left <= 0) break;
      if (line.open <= 0) continue;
      const take = Math.min(line.open, left);
      line.open -= take;
      left -= take;
      out.push({ doLineId: d.id, soItemId: line.id, qty: take });
    }
  }
  return out;
}

/**
 * Σ delivered per SO line, BOTH ways — the linked sum and the header-attributed
 * one — plus the DO-line → SO-line map the caller needs to net returns.
 *
 * Lifted out of soDeliverableRemaining (delivery-orders-mfg.ts §2) when the
 * second reading was added: the route file is over its size ceiling and may
 * only shrink, and this is an ENGINE, not a route. The linked half below is the
 * original code and its original comments, moved verbatim.
 *
 * eslint-disable-next-line @typescript-eslint/no-explicit-any — untyped client.
 */
export type LinkedDoLineRow = { id: string; so_item_id: string | null; qty: number | null; parent: { status: string | null } | null };
export type EarlyCoverageReads = { unlinkedDoLines?: Promise<UnlinkedDoLine[]>; linkedDoLines?: Promise<LinkedDoLineRow[] | null> };

export async function netDeliveredBySoItem(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  soDocNos: string[],
  soLines: CoverageSoLine[],
  earlyReads: EarlyCoverageReads = {},
  stepTimer?: StepTimer,
): Promise<{ deliveredBySoItem: Map<string, number>; doLineToSoItem: Map<string, string> }> {
  const unlinkedDoLinesRead = earlyReads.unlinkedDoLines ?? (soLines.length > 0 ? readUnlinkedDoLines(sb, soDocNos) : Promise.resolve([]));
  // Σ delivered — DO lines linked by so_item_id whose parent DO is NOT
  // cancelled (nor DRAFT — a draft hasn't shipped). PERF: collapsed from a
  // two-step "pull DO lines, then re-fetch their parent DOs to read status"
  // into ONE round-trip by embedding the parent status (PostgREST to-one
  // embed → row count unchanged, so paginateAll stays exact). The
  // CANCELLED/DRAFT decision is still made HERE in JS with the same
  // .toUpperCase() compare, and a missing parent (orphan) is excluded exactly
  // as before (its id used to be absent from the delivery_orders lookup, so
  // it never entered activeDoIds) — the delivered sum is byte-identical.
  const soItemIds = [...new Set(soLines.map((l) => l.id))];
  const linkedDoLinesReadEarly = earlyReads.linkedDoLines ? await earlyReads.linkedDoLines : null;
  const soItemIdSet = new Set(soItemIds);
  const { data: doLines, error: linkedErr } = linkedDoLinesReadEarly
    ? { data: linkedDoLinesReadEarly.filter((row) => row.so_item_id != null && soItemIdSet.has(row.so_item_id)), error: null }
    : await measureStep(stepTimer, 'deliverable-linked', chunkIn<LinkedDoLineRow>(soItemIds, (batch, from, to) => sb
    .from('delivery_order_items')
    .select('id, so_item_id, qty, parent:delivery_orders(status)')
    .in('so_item_id', batch)
    .order('id')
    .range(from, to)));
  if (linkedErr) {
    throw readFailureError('delivered_sum', linkedErr, {
      table: 'delivery_order_items',
      filter: 'so_item_id',
      in_list_size: soLines.length,
      so_docs: soDocNos.length,
    });
  }
  const doLineToSoItem = new Map<string, string>();
  const deliveredBySoItem = new Map<string, number>();
  for (const l of doLines) {
    if (!l.so_item_id || !l.parent) continue;
    /* LEAK GUARD (PRE-SHIP): a DO that has not shipped must NOT consume the SO
       line's deliverable remaining (else the real DO can't be raised and the
       picker shows phantom-delivered qty). That is DRAFT *and* LOADED — this
       line named only DRAFT until 2026-08-20, so a LOADED DO counted its own
       lines as delivered and the confirm gate then refused it against itself.
       doCountsAsDelivered is the one home; see its block in
       shared/do-shipped-states.ts. */
    if (!doCountsAsDelivered(l.parent.status)) continue;
    doLineToSoItem.set(l.id, l.so_item_id);
    deliveredBySoItem.set(l.so_item_id, (deliveredBySoItem.get(l.so_item_id) ?? 0) + Number(l.qty ?? 0));
  }

  const unlinkedDoLines = soLines.length > 0 ? await unlinkedDoLinesRead : [];
  for (const attributed of attributeUnlinkedDoLines(soLines, deliveredBySoItem, unlinkedDoLines)) {
    doLineToSoItem.set(attributed.doLineId, attributed.soItemId);
    deliveredBySoItem.set(attributed.soItemId, (deliveredBySoItem.get(attributed.soItemId) ?? 0) + attributed.qty);
  }
  return { deliveredBySoItem, doLineToSoItem };
}

type DoHeaderRow = { id: string; so_doc_no: string | null; status: string | null };
type UnlinkedRow = { id: string; delivery_order_id: string; item_code: string | null; qty: number };

/**
 * Read the unlinked DO lines sitting under the given Sales Orders and
 * attribute them. Returns [] on any read failure — the coverage engines must
 * degrade to their previous (link-only) answer rather than 500 a planning page.
 *
 * eslint-disable-next-line @typescript-eslint/no-explicit-any — `sb` is the
 * untyped Supabase client every module in this tree passes around.
 */
export async function loadUnlinkedDoCoverage(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sb: any,
  soDocNos: string[],
  soLines: CoverageSoLine[],
  linkedDeliveredBySoItem: Map<string, number>,
): Promise<AttributedDelivery[]> {
  if (soLines.length === 0) return [];
  return attributeUnlinkedDoLines(soLines, linkedDeliveredBySoItem, await readUnlinkedDoLines(sb, soDocNos));
}

export async function readReturnedBySoItem(
  sb: Parameters<typeof loadUnlinkedDoCoverage>[0],
  doLineToSoItem: Map<string, string>,
  stepTimer?: StepTimer,
): Promise<Map<string, number>> {
  const returnedBySoItem = new Map<string, number>();
  const activeDoLineIds = [...doLineToSoItem.keys()];
  if (activeDoLineIds.length === 0) return returnedBySoItem;
  const { data: drLines } = await measureStep(stepTimer, 'deliverable-returns', chunkIn<{ do_item_id: string | null; qty_returned: number | null; parent: { status: string | null } | null }>(activeDoLineIds, (batch, from, to) => sb.from('delivery_return_items').select('do_item_id, qty_returned, parent:delivery_returns(status)').in('do_item_id', batch).order('id').range(from, to)));
  for (const returnLine of drLines) {
    if (!returnLine.do_item_id || !returnLine.parent) continue;
    if ((returnLine.parent.status ?? '').toUpperCase() === 'CANCELLED') continue;
    const soItemId = doLineToSoItem.get(returnLine.do_item_id);
    if (!soItemId) continue;
    returnedBySoItem.set(soItemId, (returnedBySoItem.get(soItemId) ?? 0) + Number(returnLine.qty_returned ?? 0));
  }
  return returnedBySoItem;
}

export async function deliveredAndReturnedBySoNumber(
  sb: Parameters<typeof loadUnlinkedDoCoverage>[0],
  soDocNos: string[],
  stepTimer?: StepTimer,
): Promise<Map<string, { delivered: number; returned: number }> | null> {
  const [linkedRows, unlinkedLines] = await Promise.all([
    measureStep(stepTimer, 'deliverable-linked-by-so', readLinkedDoLinesBySoDoc(sb, soDocNos)),
    measureStep(stepTimer, 'deliverable-unlinked', readUnlinkedDoLines(sb, soDocNos)),
  ]);
  if (linkedRows === null || unlinkedLines.length > 0) return null;
  const doLineToSoItem = new Map<string, string>();
  const deliveredBySoItem = new Map<string, number>();
  for (const row of linkedRows) {
    if (!row.so_item_id || !row.parent || !doCountsAsDelivered(row.parent.status)) continue;
    doLineToSoItem.set(row.id, row.so_item_id);
    deliveredBySoItem.set(row.so_item_id, (deliveredBySoItem.get(row.so_item_id) ?? 0) + Number(row.qty ?? 0));
  }
  const returnedBySoItem = await readReturnedBySoItem(sb, doLineToSoItem, stepTimer);
  const soItemIds = new Set([...deliveredBySoItem.keys(), ...returnedBySoItem.keys()]);
  return new Map([...soItemIds].map((soItemId) => [soItemId, { delivered: deliveredBySoItem.get(soItemId) ?? 0, returned: returnedBySoItem.get(soItemId) ?? 0 }]));
}

export async function readLinkedDoLinesBySoDoc(sb: Parameters<typeof loadUnlinkedDoCoverage>[0], soDocNos: string[]): Promise<LinkedDoLineRow[] | null> {
  const docs = [...new Set(soDocNos.filter(Boolean))];
  try {
    const { data, error } = await chunkIn<LinkedDoLineRow>(docs, (batch, from, to) => sb
      .from('delivery_order_items')
      .select('id, so_item_id, qty, parent:delivery_orders(status), so_line:mfg_sales_order_items!inner(doc_no)')
      .in('so_line.doc_no', batch)
      .order('id')
      .range(from, to));
    if (!error) return data;
    // eslint-disable-next-line no-console
    console.error('[do-unlinked-coverage] linked read by SO number failed; reading by SO line instead:', error.message);
    return null;
  } catch (readError) {
    // eslint-disable-next-line no-console
    console.error('[do-unlinked-coverage] linked read by SO number failed; reading by SO line instead:', readError);
    return null;
  }
}

export async function readUnlinkedDoLines(sb: Parameters<typeof loadUnlinkedDoCoverage>[0], soDocNos: string[]): Promise<UnlinkedDoLine[]> {
  const docs = [...new Set(soDocNos.filter(Boolean))];
  if (docs.length === 0) return [];
  try {
    const { data: headers, error: hErr } = await chunkIn<DoHeaderRow>(docs, (batch, from, to) => sb
      .from('delivery_orders')
      .select('id, so_doc_no, status')
      .in('so_doc_no', batch)
      .order('id')
      .range(from, to));
    if (hErr) throw hErr;

    const docByDoId = new Map<string, string>();
    for (const h of headers ?? []) {
      if (!h.so_doc_no) continue;
      /* The same gate the linked sum applies, through the same predicate: a
         CANCELLED delivery took nothing back out of stock and a PRE-SHIP one
         (DRAFT or LOADED) has not shipped at all. Wrong in the lenient
         direction, a draft would mark an order DELIVERED — the leak the linked
         path already documents. */
      if (!doCountsAsDelivered(h.status)) continue;
      docByDoId.set(h.id, h.so_doc_no);
    }
    if (docByDoId.size === 0) return [];

    const { data: rows, error: lErr } = await chunkIn<UnlinkedRow>([...docByDoId.keys()], (batch, from, to) => sb
      .from('delivery_order_items')
      .select('id, delivery_order_id, item_code, qty')
      .is('so_item_id', null)
      .in('delivery_order_id', batch)
      .order('id')
      .range(from, to));
    if (lErr) throw lErr;

    const unlinked: UnlinkedDoLine[] = [];
    for (const r of rows) {
      const docNo = docByDoId.get(r.delivery_order_id);
      if (!docNo) continue;
      unlinked.push({ id: r.id, docNo, itemCode: r.item_code, qty: Number(r.qty ?? 0) });
    }
    return unlinked;
  } catch (e) {
    // eslint-disable-next-line no-console
    console.error('[do-unlinked-coverage] read failed; falling back to link-only coverage:', e);
    return [];
  }
}
