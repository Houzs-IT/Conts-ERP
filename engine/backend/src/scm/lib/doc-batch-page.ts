import { cleanSearch } from './outstanding-so-page';
import { escapeForOr } from './postgrest-search';

export const DOC_PAGE_MAX = 200;
const DOC_PAGE_DEFAULT = 100;
export const DOC_BATCH = 25;
export const MAX_ROUNDS = 2;
export const LINE_MATCH_DOCS = 200;
export const SUPPLIER_MATCH_MAX = 100;

export interface DocPageQuery { limit: number; cursor: string | null; q: string }

export function parseDocPageQuery(query: Record<string, string | undefined>): DocPageQuery | null {
  if (query.limit == null || query.limit === '') return null;
  const n = Number(query.limit);
  const limit = Number.isFinite(n) && n > 0 ? Math.min(DOC_PAGE_MAX, Math.floor(n)) : DOC_PAGE_DEFAULT;
  const cursor = query.cursor && query.cursor.trim() ? query.cursor.trim() : null;
  return { limit, cursor, q: cleanSearch(query.q) };
}

export function docSearchOr(numberCol: string, q: string, supplierIds: readonly string[], docIds: readonly string[]): string | null {
  const s = escapeForOr(q);
  const parts: string[] = [];
  if (s) parts.push(`${numberCol}.ilike.%${s}%`);
  if (supplierIds.length > 0) parts.push(`supplier_id.in.(${supplierIds.join(',')})`);
  if (docIds.length > 0) parts.push(`id.in.(${docIds.join(',')})`);
  return parts.length > 0 ? parts.join(',') : null;
}

export function distinctCapped(values: ReadonlyArray<string | null | undefined>, max: number): string[] {
  const seen = new Set<string>();
  for (const v of values) {
    if (!v || seen.has(v)) continue;
    seen.add(v);
    if (seen.size >= max) break;
  }
  return [...seen];
}

export function takeWholeDocs<L>(
  docOrder: readonly string[], lines: readonly L[], docOf: (l: L) => string, want: number,
): { lines: L[]; lastDoc: string | null; more: boolean } {
  const byDoc = new Map<string, L[]>();
  for (const l of lines) {
    const k = docOf(l);
    const arr = byDoc.get(k) ?? [];
    arr.push(l);
    byDoc.set(k, arr);
  }
  const out: L[] = [];
  let lastDoc: string | null = null;
  for (let i = 0; i < docOrder.length; i++) {
    const doc = docOrder[i]!;
    out.push(...(byDoc.get(doc) ?? []));
    lastDoc = doc;
    if (out.length >= want) return { lines: out, lastDoc, more: i < docOrder.length - 1 };
  }
  return { lines: out, lastDoc, more: false };
}

export interface DocBatch { docs: string[]; more: boolean; error: string | null }

export async function readDocPage<L>(args: {
  limit: number;
  cursor: string | null;
  readBatch: (after: string | null, n: number) => Promise<DocBatch>;
  linesFor: (docs: string[]) => Promise<{ lines: L[]; error: string | null }>;
  docOf: (l: L) => string;
}): Promise<{ lines: L[]; nextCursor: string | null; error: string | null }> {
  const picked: L[] = [];
  let cursor = args.cursor;
  let more = true;
  for (let round = 0; round < MAX_ROUNDS && picked.length < args.limit; round++) {
    const batch = await args.readBatch(cursor, DOC_BATCH);
    if (batch.error) return { lines: [], nextCursor: null, error: batch.error };
    if (batch.docs.length === 0) { more = false; break; }
    const got = await args.linesFor(batch.docs);
    if (got.error) return { lines: [], nextCursor: null, error: got.error };
    const took = takeWholeDocs(batch.docs, got.lines, args.docOf, args.limit - picked.length);
    picked.push(...took.lines);
    cursor = took.more ? took.lastDoc : batch.docs[batch.docs.length - 1]!;
    more = took.more || batch.more;
    if (!more) break;
  }
  return { lines: picked, nextCursor: more ? cursor : null, error: null };
}
