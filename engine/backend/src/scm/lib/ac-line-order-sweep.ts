export interface BookFingerprint {
  DocNo: string;
  Lines: number;
  Codes: string;
}

export type SweepVerdict =
  | 'match'
  | 'order'
  | 'extra_in_book'
  | 'missing_in_book'
  | 'different'
  | 'not_in_book'
  | 'cannot_compose';

export const SWEEP_FAILING: readonly SweepVerdict[] = [
  'order', 'extra_in_book', 'missing_in_book', 'different', 'not_in_book',
];

export function bookCodesOf(f: Pick<BookFingerprint, 'Codes'>): string[] {
  return f.Codes.length === 0 ? [] : f.Codes.split('|');
}

function multisetMinus(a: readonly string[], b: readonly string[]): string[] {
  const left = new Map<string, number>();
  for (const x of b) left.set(x, (left.get(x) ?? 0) + 1);
  const out: string[] = [];
  for (const x of a) {
    const n = left.get(x) ?? 0;
    if (n > 0) left.set(x, n - 1);
    else out.push(x);
  }
  return out;
}

export function compareLineOrder(
  book: readonly string[] | null,
  erp: readonly string[] | null,
): SweepVerdict {
  if (erp === null) return 'cannot_compose';
  if (book === null) return 'not_in_book';
  if (book.length === erp.length && book.every((c, i) => c === erp[i])) return 'match';
  const extra = multisetMinus(book, erp);
  const missing = multisetMinus(erp, book);
  if (extra.length === 0 && missing.length === 0) return 'order';
  if (missing.length === 0) return 'extra_in_book';
  if (extra.length === 0) return 'missing_in_book';
  return 'different';
}

export interface SweepRow {
  docNo: string;
  verdict: SweepVerdict;
  bookLines: number | null;
  erpLines: number | null;
}

export interface SweepSummary {
  total: number;
  byVerdict: Record<SweepVerdict, number>;
  failing: SweepRow[];
}

const ALL_VERDICTS: readonly SweepVerdict[] = [
  'match', 'order', 'extra_in_book', 'missing_in_book', 'different',
  'not_in_book', 'cannot_compose',
];

const SEVERITY: readonly SweepVerdict[] = [
  'extra_in_book', 'different', 'missing_in_book', 'not_in_book', 'order',
  'cannot_compose', 'match',
];

export function summariseSweep(rows: readonly SweepRow[], cap: number): SweepSummary {
  const byVerdict = Object.fromEntries(ALL_VERDICTS.map((v) => [v, 0])) as Record<SweepVerdict, number>;
  for (const r of rows) byVerdict[r.verdict] += 1;
  const failing = rows
    .filter((r) => SWEEP_FAILING.includes(r.verdict))
    .sort((a, b) => SEVERITY.indexOf(a.verdict) - SEVERITY.indexOf(b.verdict)
      || a.docNo.localeCompare(b.docNo))
    .slice(0, cap);
  return { total: rows.length, byVerdict, failing };
}
