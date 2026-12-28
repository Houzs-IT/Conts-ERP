import { ExportTruncatedError } from './po-list-export';

export type LineExportCell = string | number | null;

export type LineExportBody = {
  columns: string[];
  rows: LineExportCell[][];
  lineCount: number;
  truncated: boolean;
};

export function checkLineExportBody<B extends LineExportBody>(body: B, columns: readonly string[], what: string): B {
  if (body.truncated) throw new ExportTruncatedError(what);
  if (body.columns.join('|') !== columns.join('|')) {
    throw new Error('The server sent a different set of export columns than this page expects. Reload the page and export again.');
  }
  return body;
}

export async function writeLineExportXlsx(
  columns: readonly string[],
  numberFormats: Partial<Record<string, string>>,
  rows: LineExportCell[][],
  sheetName: string,
  fileName: string,
): Promise<void> {
  const XLSX = await import('../../../lib/xlsx-runtime');
  const ws = XLSX.utils.aoa_to_sheet([[...columns], ...rows]) as Record<string, unknown>;
  columns.forEach((col, c) => {
    const fmt = numberFormats[col];
    if (!fmt) return;
    for (let r = 1; r <= rows.length; r += 1) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })] as { t?: string; z?: string } | undefined;
      if (cell && cell.t === 'n') cell.z = fmt;
    }
  });
  ws['!cols'] = columns.map((col) => ({ wch: Math.min(42, Math.max(10, col.length + 2)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFileXLSX(wb, fileName);
}

export async function fetchByIdChunks<V>(
  ids: string[],
  size: number,
  concurrency: number,
  fetchChunk: (chunk: string[]) => Promise<Record<string, V> | undefined>,
): Promise<Map<string, V>> {
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += size) chunks.push(ids.slice(i, i + size));
  const out = new Map<string, V>();
  let next = 0;
  const worker = async () => {
    while (next < chunks.length) {
      const chunk = chunks[next++]!;
      for (const [k, v] of Object.entries((await fetchChunk(chunk)) ?? {})) out.set(k, v);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, chunks.length) }, worker));
  return out;
}
