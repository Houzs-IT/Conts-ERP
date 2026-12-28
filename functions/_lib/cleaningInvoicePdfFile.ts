import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage } from 'pdf-lib';
import { type Company, longDate, ringgit } from './letterhead';
import { safe } from '../../src/lib/statementPdf';

export interface CleaningInvoiceDoc {
  invoiceNo: string; invoiceDate: string; customerName: string; phone: string | null; address: string | null;
  totalSen: number; outstandingSen: number; status: string;
  lines: { day: string | null; description: string; amountSen: number }[];
  payments: { paidAt: string; method: string; amountSen: number; receiptNo: string | null; receiptStatus: string | null }[];
}

const METHOD: Record<string, string> = { cash: 'Cash', transfer: 'Bank transfer' };
const MM = 72 / 25.4, W = 210 * MM, H = 297 * MM, L = 18 * MM, R = W - 18 * MM;
const INK = rgb(0.08, 0.08, 0.08), MUTED = rgb(0.42, 0.41, 0.39), LINE = rgb(0.2, 0.2, 0.2), SOFT = rgb(0.85, 0.84, 0.82), VOID = rgb(0.75, 0.1, 0.1);

export async function cleaningInvoicePdf(inv: CleaningInvoiceDoc, company: Company, logo?: Uint8Array | null): Promise<Uint8Array> {
  const cancelled = inv.status === 'CANCELLED';
  const doc = await PDFDocument.create();
  doc.setTitle(`Invoice ${inv.invoiceNo}`);
  doc.setAuthor(safe(company.legalName));
  let page = doc.addPage([W, H]);
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  let image: PDFImage | null = null;
  if (logo?.length) { try { image = await doc.embedPng(logo); } catch { image = null; } }
  let y = H - 18 * MM;
  const t = (str: string, x: number, at: number, o: { size?: number; f?: PDFFont; right?: boolean; center?: boolean; color?: typeof INK } = {}) => {
    const size = o.size ?? 10, f = o.f ?? font, txt = safe(String(str ?? '').replace(/[–—]/g, '-'));
    const w = f.widthOfTextAtSize(txt, size);
    page.drawText(txt, { x: o.right ? x - w : o.center ? x - w / 2 : x, y: at, size, font: f, color: o.color ?? INK });
  };
  const rule = (at: number, thick = 0.8, color = LINE) => page.drawLine({ start: { x: L, y: at }, end: { x: R, y: at }, thickness: thick, color });
  const wrap = (str: string, width: number, size = 10, f: PDFFont = font) => {
    const out: string[] = [];
    let cur = '';
    for (const w of safe(str).split(' ').filter(Boolean)) {
      const next = cur ? `${cur} ${w}` : w;
      if (f.widthOfTextAtSize(next, size) > width && cur) { out.push(cur); cur = w; } else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  const room = (need: number) => { if (y - need < 18 * MM) { page = doc.addPage([W, H]); y = H - 18 * MM; } };

  const logoW = 30 * MM, textW = R - L - logoW - 12 * MM;
  const top = y;
  t(company.legalName.toUpperCase(), L, y - 4, { size: 17, f: bold }); y -= 20;
  if (company.companyNumber) { t(`Company No: ${company.companyNumber}`, L, y, { size: 8.5 }); y -= 13; }
  for (const part of wrap(company.address.replace(/\s*\n\s*/g, ', ').toUpperCase(), textW, 9, bold)) { t(part, L, y, { size: 9, f: bold }); y -= 12; }
  const contact = [company.phone && `TEL: ${company.phone}`, company.email && `EMAIL: ${company.email}`].filter(Boolean).join(' | ');
  if (contact) { t(contact, L, y, { size: 9 }); y -= 12; }
  if (image) {
    const h = logoW * (image.height / image.width);
    page.drawImage(image, { x: R - logoW, y: top - h, width: logoW, height: h });
    y = Math.min(y, top - h - 4);
  }
  y -= 2; rule(y); y -= 26;

  t('INVOICE', L, y, { size: 17, f: bold }); t(inv.invoiceNo, R, y, { size: 12, f: bold, right: true }); y -= 24;
  if (cancelled) { t('This invoice is cancelled.', L, y, { f: bold, color: VOID }); y -= 18; }

  const valueX = L + 40 * MM, leftW = R - 80 * MM - valueX;
  const dateText = longDate(inv.invoiceDate);
  t(dateText, R, y, { right: true });
  t('Invoice date', R - bold.widthOfTextAtSize(safe(dateText), 10) - 14 * MM, y, { f: bold, right: true });
  const left: [string, string][] = [
    ['Bill to', inv.customerName],
    ...(inv.address ? [['Address', inv.address] as [string, string]] : []),
    ...(inv.phone ? [['Phone', inv.phone] as [string, string]] : []),
  ];
  for (const [k, v] of left) {
    t(k, L, y, { f: bold });
    for (const line of wrap(v, leftW)) { t(line, valueX, y); y -= 15; }
  }
  y -= 8;

  const cDesc = L + 20 * MM, cDate = R - 62 * MM;
  rule(y); y -= 14;
  t('No', L + 2 * MM, y, { size: 9, f: bold }); t('Description', cDesc, y, { size: 9, f: bold }); t('Date', cDate, y, { size: 9, f: bold }); t('Amount', R, y, { size: 9, f: bold, right: true });
  y -= 8; rule(y); y -= 17;
  inv.lines.forEach((l, i) => {
    const desc = wrap(l.description, cDate - cDesc - 6 * MM);
    room(15 * desc.length + 12);
    t(String(i + 1), L + 2 * MM, y); t(longDate(l.day), cDate, y); t(ringgit(l.amountSen), R, y, { right: true });
    for (const line of desc) { t(line, cDesc, y); y -= 14; }
    y += 2; rule(y, 0.5, SOFT); y -= 17;
  });
  room(40);
  t('Total', L + 2 * MM, y, { size: 11, f: bold }); t(ringgit(inv.totalSen), R, y, { size: 11, f: bold, right: true }); y -= 9;
  rule(y); y -= 17;
  const paid = inv.payments.filter(p => p.receiptStatus !== 'CANCELLED');
  for (const p of paid) {
    room(16);
    const label = `Paid ${longDate(p.paidAt)}, ${METHOD[p.method] ?? p.method}${p.receiptNo && p.receiptStatus === 'FORMAL' ? ` (${p.receiptNo})` : ''}`;
    t(label, L + 2 * MM, y, { color: MUTED }); t(`- ${ringgit(p.amountSen)}`, R, y, { right: true, color: MUTED }); y -= 15;
  }
  if (paid.length) { t('Balance due', L + 2 * MM, y, { size: 11, f: bold }); t(ringgit(inv.outstandingSen), R, y, { size: 11, f: bold, right: true }); y -= 9; rule(y); y -= 17; }

  room(40);
  y -= 10; rule(y, 0.8); y -= 20;
  t('This document was generated by computer.', (L + R) / 2, y, { size: 10, center: true, color: MUTED });

  if (cancelled) for (const p of doc.getPages()) p.drawText('CANCELLED', { x: W / 2 - 170, y: H / 2 - 30, size: 80, font: bold, color: VOID, opacity: 0.12 });
  return doc.save();
}
