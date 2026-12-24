import { chunkIn } from './paginate-all';
import { pageWithTruncation, type RawPage } from './outstanding-po-lines';

type QueryError = { message: string; code?: string } | null;

export const EXPORT_WINDOW = 500;
export type ExportWindow = { offset: number; limit: number };

export function readExportWindow(query: (key: string) => string | undefined): ExportWindow {
  const int = (v: string | undefined) => (v !== undefined && /^\d+$/.test(v) ? Number(v) : null);
  const limit = int(query('limit'));
  return { offset: int(query('offset')) ?? 0, limit: Math.min(Math.max(limit ?? EXPORT_WINDOW, 1), EXPORT_WINDOW) };
}

type LinePage<L> = PromiseLike<{ data: L[] | null; error: QueryError }>;

export type DocumentLineExportRead<H extends { id: string }, L> = {
  headers: (from: number, to: number) => RawPage;
  lines: (headerIds: string[], from: number, to: number) => LinePage<L>;
  parentOf: (line: L) => string | null | undefined;
};

export type DocumentLineExportResult<H, L> =
  | { error: string }
  | { error: null; headers: H[]; linesByHeader: Map<string, L[]>; lineCount: number; truncated: boolean };

export async function readDocumentsWithLines<H extends { id: string }, L>(
  read: DocumentLineExportRead<H, L>,
): Promise<DocumentLineExportResult<H, L>> {
  const head = await pageWithTruncation<H>(read.headers);
  if (head.error) return { error: `headers: ${head.error.message}` };
  const headers = head.data ?? [];

  const ids = [...new Set(headers.map((h) => h.id))];
  const lineRead = await chunkIn<L>(ids, (batch, from, to) => read.lines(batch, from, to));
  if (lineRead.error) return { error: `lines: ${lineRead.error.message}` };

  const linesByHeader = new Map<string, L[]>();
  for (const line of lineRead.data) {
    const parent = read.parentOf(line);
    if (!parent) continue;
    const arr = linesByHeader.get(parent) ?? [];
    arr.push(line);
    linesByHeader.set(parent, arr);
  }
  return { error: null, headers, linesByHeader, lineCount: lineRead.data.length, truncated: head.truncated };
}

export async function lookupByIds<T extends { id: string }>(
  ids: Iterable<string | null | undefined>,
  query: (batch: string[], from: number, to: number) => PromiseLike<{ data: T[] | null; error: QueryError }>,
): Promise<{ error: string | null; byId: Map<string, T> }> {
  const wanted = [...new Set([...ids].filter((x): x is string => !!x))];
  const byId = new Map<string, T>();
  if (wanted.length === 0) return { error: null, byId };
  const res = await chunkIn<T>(wanted, query);
  if (res.error) return { error: res.error.message, byId };
  for (const row of res.data) byId.set(row.id, row);
  return { error: null, byId };
}
