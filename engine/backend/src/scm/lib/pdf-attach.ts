import { PDFDocument, StandardFonts } from 'pdf-lib';

export type PdfAttachment = { fileName: string; mime: string; bytes: ArrayBuffer };

const A4_W = 595.28;
const A4_H = 841.89;
const MARGIN = 28;

const ascii = (s: string): string => s.replace(/[^\x20-\x7e]/g, '?');

async function appendAttachment(out: PDFDocument, f: PdfAttachment): Promise<void> {
  try {
    if (f.mime === 'application/pdf') {
      const src = await PDFDocument.load(f.bytes, { ignoreEncryption: true });
      const pages = await out.copyPages(src, src.getPageIndices());
      for (const p of pages) out.addPage(p);
    } else if (f.mime === 'image/png' || f.mime === 'image/jpeg') {
      const img = f.mime === 'image/png' ? await out.embedPng(f.bytes) : await out.embedJpg(f.bytes);
      const page = out.addPage([A4_W, A4_H]);
      const scale = Math.min((A4_W - MARGIN * 2) / img.width, (A4_H - MARGIN * 2) / img.height, 1);
      const w = img.width * scale;
      const h = img.height * scale;
      page.drawImage(img, { x: (A4_W - w) / 2, y: (A4_H - h) / 2, width: w, height: h });
    } else {
      throw new Error(`${f.mime} cannot be embedded on the Worker`);
    }
  } catch (e) {
    const page = out.addPage([A4_W, A4_H]);
    const font = await out.embedFont(StandardFonts.Helvetica);
    page.drawText('Attached file could not be embedded in this print:', { x: MARGIN, y: A4_H - 64, size: 12, font });
    page.drawText(ascii(f.fileName), { x: MARGIN, y: A4_H - 84, size: 11, font });
    page.drawText(ascii(e instanceof Error ? e.message.slice(0, 140) : 'unknown error'), { x: MARGIN, y: A4_H - 102, size: 9, font });
    page.drawText('Open the voucher in the system to view the original file.', { x: MARGIN, y: A4_H - 122, size: 9, font });
  }
}

export async function mergePdfWithAttachments(
  base: ArrayBuffer,
  attachments: PdfAttachment[],
): Promise<Uint8Array> {
  const out = await PDFDocument.load(base);
  for (const f of attachments) await appendAttachment(out, f);
  return out.save();
}

export async function assemblePvBatchPdf(
  parts: Array<{ voucher: ArrayBuffer; files: PdfAttachment[] }>,
): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  for (const part of parts) {
    const src = await PDFDocument.load(part.voucher);
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
    for (const f of part.files) await appendAttachment(out, f);
  }
  return out.save();
}
