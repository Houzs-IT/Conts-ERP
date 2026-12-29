// Conts only: the AutoCount receipts behind what a customer had paid on an order before go-live (owner, 29 Dec 2026: the
// print gave that money one line with no date; migration 0578). The figure stays where it is
// (scm/lib/so-paid-before-golive); these say what it is made of, for the order's page, its print and the phone. They are
// shown only while they add up to it, else the figure is one line as before. Nothing is posted.
import { chunkIn } from '../scm/lib/paginate-all';
import { readSoPaidBeforeGoLive } from '../scm/lib/so-paid-before-golive';
import { fmtSen } from '../scm/shared/format';
import type { OpeningImportResult } from './opening';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped as everywhere in acc/ */
type Db = any;

/** One receipt as the order's page is given it. `method`: how the money came in, where it is known. */
export type EarlierReceipt = { received_on: string; receipt_no: string; method: string | null; amount_sen: number };
/** One row of finance's list, from the browser. */
export type EarlierReceiptRow = { soDocNo: string; receiptNo: string; receivedOn: string; method?: string | null; amountSen: number };

const COLUMNS = 'so_doc_no, receipt_no, received_on, method, amount_sen';
const WRITE_CHUNK = 500;

const text = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const isDay = (v: string): boolean => {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN;
  return !Number.isNaN(at) && new Date(at).toISOString().slice(0, 10) === v;
};
const totalOf = (receipts: readonly EarlierReceipt[]): number => receipts.reduce((sum, r) => sum + r.amount_sen, 0);
const receiptOf = (r: Record<string, unknown>): EarlierReceipt => ({
  received_on: String(r.received_on).slice(0, 10), receipt_no: String(r.receipt_no), method: r.method == null ? null : String(r.method), amount_sen: Number(r.amount_sen),
});

/** The receipts `earlierSen` is made of, oldest first. Null when there are none, they do not add up to it, or they could
    not be read: the reader then gives the figure one line, which is right without them. */
export async function readEarlierReceipts(sb: Db, soDocNo: string, earlierSen: number): Promise<EarlierReceipt[] | null> {
  if (!(earlierSen > 0)) return null;
  const { data, error } = await sb.from('so_autocount_receipts').select(COLUMNS).eq('so_doc_no', soDocNo).order('received_on').order('receipt_no');
  if (error) { console.error('[earlier receipts] read failed:', soDocNo, error.message); return null; }
  const receipts = ((data ?? []) as Record<string, unknown>[]).map(receiptOf);
  return receipts.length > 0 && totalOf(receipts) === earlierSen ? receipts : null;
}

/** What is wrong with one order's receipts, or null. `paidSen`: what it had paid before go-live; undefined when it is not
    a live order of this company. */
function problemOf(soDocNo: string, receipts: readonly EarlierReceipt[], paidSen: number | undefined): string | null {
  if (!soDocNo) return 'A row has no order.';
  if (paidSen === undefined) return 'Not a live sales order of this company.';
  const seen = new Set<string>();
  for (const r of receipts) {
    if (!r.receipt_no) return 'A receipt has no number.';
    if (seen.has(r.receipt_no)) return `${r.receipt_no} is in the list twice.`;
    seen.add(r.receipt_no);
    if (!isDay(r.received_on)) return `${r.receipt_no}: the date is not a date (YYYY-MM-DD).`;
    if (!Number.isInteger(r.amount_sen) || r.amount_sen <= 0) return `${r.receipt_no}: the amount must be above zero.`;
  }
  const total = totalOf(receipts);
  return total === paidSen ? null : `Its receipts add up to ${fmtSen(total)}, but ${fmtSen(paidSen)} was paid on it before go-live.`;
}

const keyOf = (doc: string, r: EarlierReceipt): string => [doc, r.receipt_no, r.received_on, r.method ?? '', r.amount_sen].join('|');

/** Finance's list, order by order: an order's receipts are taken together, in place of the ones it had, or refused together
    with the reason. The same list can be brought in again. The counts are receipts; `errors` names orders.
    An order half written by a failure is no harm: its receipts do not add up, so its page keeps the one line. */
export async function importEarlierReceipts(sb: Db, companyId: number, rows: readonly EarlierReceiptRow[], by: string | null): Promise<OpeningImportResult> {
  const out: OpeningImportResult = { created: 0, skipped: 0, errors: [] };
  const given = new Map<string, EarlierReceipt[]>();
  for (const r of rows) {
    const doc = text(r.soDocNo);
    const receipt = { received_on: text(r.receivedOn), receipt_no: text(r.receiptNo), method: text(r.method) || null, amount_sen: Number(r.amountSen) };
    given.set(doc, [...(given.get(doc) ?? []), receipt]);
  }
  const docs = [...given.keys()].filter(Boolean);
  const refuseAll = (why: string): OpeningImportResult => ({ ...out, errors: [...given.keys()].map((docNo) => ({ docNo, error: why })) });

  const orders = await chunkIn<{ doc_no: string; so_kind: string | null; status: string | null }>(docs, (part, from, to) =>
    sb.from('mfg_sales_orders').select('doc_no, so_kind, status').eq('company_id', companyId).in('doc_no', part).order('doc_no').range(from, to));
  if (orders.error) return refuseAll(`The orders could not be read: ${orders.error.message}`);
  const live = orders.data.filter((o) => String(o.status ?? '') !== 'CANCELLED');
  const paid = await readSoPaidBeforeGoLive(sb, live, companyId);
  if (!paid.ok) return refuseAll(`What was paid before go-live could not be read: ${paid.reason}`);
  const paidOf = new Map(live.map((o) => [o.doc_no, paid.sen.get(o.doc_no) ?? 0]));
  const had = await chunkIn<Record<string, unknown>>(docs, (part, from, to) =>
    sb.from('so_autocount_receipts').select(COLUMNS).in('so_doc_no', part).order('so_doc_no').order('receipt_no').range(from, to));
  if (had.error) return refuseAll(`The receipts could not be read: ${had.error.message}`);
  const there = new Set(had.data.map((r) => keyOf(String(r.so_doc_no), receiptOf(r))));

  const fresh: Array<EarlierReceipt & { so_doc_no: string }> = [];
  for (const [doc, receipts] of given) {
    const problem = problemOf(doc, receipts, paidOf.get(doc));
    if (problem) { out.errors.push({ docNo: doc, error: problem }); continue; }
    const listed = new Set(receipts.map((r) => r.receipt_no));
    const gone = had.data.filter((r) => String(r.so_doc_no) === doc && !listed.has(String(r.receipt_no))).map((r) => String(r.receipt_no));
    const drop = gone.length === 0 ? null : await sb.from('so_autocount_receipts').delete().eq('so_doc_no', doc).in('receipt_no', gone);
    if (drop?.error) { out.errors.push({ docNo: doc, error: `Not saved: ${drop.error.message}` }); continue; }
    const isNew = (r: EarlierReceipt): boolean => !there.has(keyOf(doc, r));
    fresh.push(...receipts.filter(isNew).map((r) => ({ so_doc_no: doc, ...r })));
    out.skipped += receipts.filter((r) => !isNew(r)).length;
  }
  const setAt = new Date().toISOString();
  for (let i = 0; i < fresh.length; i += WRITE_CHUNK) {
    const part = fresh.slice(i, i + WRITE_CHUNK);
    const { error } = await sb.from('so_autocount_receipts')
      .upsert(part.map((r) => ({ ...r, company_id: companyId, set_by: by, set_at: setAt })), { onConflict: 'so_doc_no,receipt_no' });
    if (error) out.errors.push(...[...new Set(part.map((r) => r.so_doc_no))].map((docNo) => ({ docNo, error: `Not saved: ${error.message}` })));
    else out.created += part.length;
  }
  return out;
}
