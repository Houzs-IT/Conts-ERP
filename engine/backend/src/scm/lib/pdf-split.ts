import { PDFDocument } from 'pdf-lib';

export const MAX_SPLIT_PAGES = 24;

export const MAX_SPLIT_INPUT_BYTES = 4 * 1024 * 1024;
export const MAX_SPLIT_OUTPUT_RATIO = 3;

export type SplitResult =
  | { ok: true; pages: Uint8Array[] }
  | { ok: false; reason: 'unreadable' | 'no_pages' | 'too_many_pages' | 'output_too_big'; pageCount?: number };

export async function splitPdfPages(bytes: Uint8Array): Promise<SplitResult> {
  let src: PDFDocument;
  try {
    src = await PDFDocument.load(bytes);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }
  const n = src.getPageCount();
  if (n === 0) return { ok: false, reason: 'no_pages', pageCount: 0 };
  if (n > MAX_SPLIT_PAGES) return { ok: false, reason: 'too_many_pages', pageCount: n };
  const pages: Uint8Array[] = [];
  const budget = bytes.length * MAX_SPLIT_OUTPUT_RATIO;
  let total = 0;
  for (let i = 0; i < n; i += 1) {
    const doc = await PDFDocument.create();
    const [page] = await doc.copyPages(src, [i]);
    doc.addPage(page!);
    const out = await doc.save();
    total += out.length;
    if (total > budget) return { ok: false, reason: 'output_too_big', pageCount: n };
    pages.push(out);
  }
  return { ok: true, pages };
}
