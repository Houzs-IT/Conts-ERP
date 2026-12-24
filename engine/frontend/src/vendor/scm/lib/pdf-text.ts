export type PdfTextCell = { x: number; t: string };
export type PdfTextLine = { y: number; cells: PdfTextCell[] };
export type PdfTextPage = { lines: PdfTextLine[] };
export type PdfText = { kind: typeof PDF_TEXT_KIND; pages: PdfTextPage[] };

export const PDF_TEXT_KIND = 'houzs-pdf-text/1';

const LINE_TOLERANCE = 2;

export async function extractPdfText(data: ArrayBuffer): Promise<PdfText> {
  const pdfjs = await import('pdfjs-dist');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  try {
    const pages: PdfTextPage[] = [];
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const rows = new Map<number, PdfTextCell[]>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const x = Math.round(item.transform[4] ?? 0);
        const y = Math.round(item.transform[5] ?? 0);
        let key = y;
        for (const k of rows.keys()) { if (Math.abs(k - y) <= LINE_TOLERANCE) { key = k; break; } }
        const cell = { x, t: item.str };
        const at = rows.get(key);
        if (at) at.push(cell); else rows.set(key, [cell]);
      }
      pages.push({
        lines: [...rows.entries()]
          .sort((a, b) => b[0] - a[0])
          .map(([y, cells]) => ({ y, cells: [...cells].sort((a, b) => a.x - b.x) })),
      });
    }
    return { kind: PDF_TEXT_KIND, pages };
  } finally {
    await doc.destroy();
  }
}
