import { STOCK_BUCKETS, emptyBuckets, type StockBucket } from '../scm/lib/stock-bucket';

/* eslint-disable @typescript-eslint/no-explicit-any -- PostgREST client, untyped in this family */
type Db = any;

export type BooksOpening = {
  booksStart: string;
  openingDate: string;
  stock: Record<StockBucket, number>;
  stockTotalSen: number;
  /** Set once the owner calls the opening final; the Opening Balance page then refuses every change. */
  lockedAt: string | null;
  lockedBy: string | null;
};

export const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/** The stored opening_stock ({"customer": sen, …}) as whole sen per bucket. A
    key that is not a bucket, or an amount that is not whole sen, is refused —
    a wrong opening stock must stop the statement, never be read as nought. */
export function parseOpeningStock(v: unknown): { ok: true; stock: Record<StockBucket, number> } | { ok: false; reason: string } {
  const stock = emptyBuckets();
  if (v == null) return { ok: true, stock };
  if (typeof v !== 'object' || Array.isArray(v)) return { ok: false, reason: 'opening_stock is not an object of buckets' };
  for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!(STOCK_BUCKETS as readonly string[]).includes(k)) return { ok: false, reason: `opening_stock names "${k}", which is not a stock bucket` };
    const n = Number(raw);
    if (!Number.isSafeInteger(n)) return { ok: false, reason: `opening_stock.${k} is not a whole number of sen` };
    stock[k as StockBucket] = n;
  }
  return { ok: true, stock };
}

export async function loadBooksOpening(sb: Db, companyId: number): Promise<{ ok: true; opening: BooksOpening | null } | { ok: false; reason: string }> {
  const { data, error } = await sb.from('acc_company_settings')
    .select('books_start_date, opening_stock, opening_locked_at, opening_locked_by')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) return { ok: false, reason: `books opening: ${error.message}` };
  const row = (data ?? null) as { books_start_date?: string | null; opening_stock?: unknown; opening_locked_at?: string | null; opening_locked_by?: string | null } | null;
  const start = String(row?.books_start_date ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return { ok: true, opening: null };
  const parsed = parseOpeningStock(row?.opening_stock);
  if (!parsed.ok) return { ok: false, reason: parsed.reason };
  return {
    ok: true,
    opening: {
      booksStart: start,
      openingDate: dayBefore(start),
      stock: parsed.stock,
      stockTotalSen: STOCK_BUCKETS.reduce((s, b) => s + parsed.stock[b], 0),
      lockedAt: row?.opening_locked_at ?? null,
      lockedBy: row?.opening_locked_by ?? null,
    },
  };
}

/** What a normal screen answers when asked to edit, post or cancel an opening
    document (journal_entries.opening and its bill / note / debtor bill or
    receipt): the
    books' 31/08 balance is changed on the Opening Balance page, which re-posts
    it as an opening entry and honours the lock. Re-posted by the normal path
    it would be booked as an ordinary entry dated before the books start — and
    the books would silently lose it. */
export const openingDocumentRefusal = (docNo: string): { error: 'opening_document'; message: string } => ({
  error: 'opening_document',
  message: `${docNo} is part of the books' opening balance — change it on Finance › Opening Balance.`,
});

export type StockFrom =
  | { from: 'engine'; date: string }
  | { from: 'fixed'; buckets: Record<StockBucket, number>; totalSen: number };

const nothing = (): StockFrom => ({ from: 'fixed', buckets: emptyBuckets(), totalSen: 0 });
const openingStock = (o: BooksOpening): StockFrom => ({ from: 'fixed', buckets: { ...o.stock }, totalSen: o.stockTotalSen });

export function pnlStockFrom(o: BooksOpening | null, from: string, to: string): { opening: StockFrom; closing: StockFrom } {
  if (o && to < o.booksStart) return { opening: nothing(), closing: nothing() };
  return {
    opening: o && from <= o.booksStart ? openingStock(o) : { from: 'engine', date: dayBefore(from) },
    closing: { from: 'engine', date: to },
  };
}

export function balanceSheetStockFrom(o: BooksOpening | null, asOf: string): { opening: StockFrom; closing: StockFrom } {
  if (!o) return { opening: nothing(), closing: { from: 'engine', date: asOf } };
  if (asOf < o.openingDate) return { opening: nothing(), closing: nothing() };
  return { opening: openingStock(o), closing: asOf < o.booksStart ? openingStock(o) : { from: 'engine', date: asOf } };
}
