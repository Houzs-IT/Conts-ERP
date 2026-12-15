/**
 * An outside cleaning client's invoice as a real PDF file: the same letterhead, parties, lines, payments and balance
 * as the print page (api/housekeeping/cleaning-invoices/[id]/print.ts). GET …/print?format=pdf answers it, so the
 * Outside billing screen's "Download" saves a file the office can send on (owner, 15 Dec 2026).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { type Company, longDate, ringgit } from './letterhead';
import { phone } from '../../src/lib/phone';
import { safe } from '../../src/lib/statementPdf';

export interface CleaningInvoiceDoc {
  invoiceNo: string; invoiceDate: string; customerName: string; phone: string | null; address: string | null;
  totalSen: number; outstandingSen: number; status: string;
  lines: { day: string | null; description: string; amountSen: number }[];
  payments: { paidAt: string; method: string; amountSen: number; receiptNo: string | null; receiptStatus: string | null }[];
}

const METHOD: Record<string, string> = { cash: 'Cash', transfer: 'Bank transfer' };
const MM = 72 / 25.4, W = 210 * MM, H = 297 * MM, L = 15 * MM, R = W - 15 * MM;
const INK = rgb(0.08, 0.08, 0.08), MUTED = rgb(0.42, 0.41, 0.39), LINE = rgb(0.2, 0.2, 0.2), VOID = rgb(0.75, 0.1, 0.1);

export async function cleaningInvoicePdf(inv: CleaningInvoiceDoc, company: Company): Promise<Uint8Array> {
  const cancelled = inv.status === 'CANCELLED';
  const doc = await PDFDocument.create();
  doc.setTitle(`Invoice ${inv.invoiceNo}`);
  doc.setAuthor(safe(company.legalName));
  let page = doc.addPage([W, H]);
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  let y = H - 16 * MM;
  const t = (str: string, x: number, at: number, o: { size?: number; f?: PDFFont; right?: boolean; color?: typeof INK } = {}) => {
    const size = o.size ?? 10, f = o.f ?? font, txt = safe(String(str ?? '').replace(/[–—]/g, '-'));
    page.drawText(txt, { x: o.right ? x - f.widthOfTextAtSize(txt, size) : x, y: at, size, font: f, color: o.color ?? INK });
  };
  const rule = (at: number, thick = 0.8) => page.drawLine({ start: { x: L, y: at }, end: { x: R, y: at }, thickness: thick, color: LINE });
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
  const room = (need: number) => { if (y - need < 22 * MM) { page = doc.addPage([W, H]); y = H - 16 * MM; } };

  // Letterhead, as the print page's.
  t(company.legalName.toUpperCase(), L, y, { size: 16, f: bold }); y -= 13;
  if (company.companyNumber) { t(`(${company.companyNumber})`, L, y, { size: 9 }); y -= 11; }
  for (const line of company.address.split('\n').filter(Boolean)) for (const part of wrap(line.toUpperCase(), R - L, 9, bold)) { t(part, L, y, { size: 9, f: bold }); y -= 10.5; }
  const contact = [phone(company.phone), company.email].filter(Boolean).join('  ');
  if (contact) { t(contact, L, y, { size: 9 }); y -= 10.5; }
  y -= 4; rule(y, 1.5); y -= 24;

  t('INVOICE', L, y, { size: 17, f: bold }); t(inv.invoiceNo, R, y, { size: 12, f: bold, right: true }); y -= 18;
  if (cancelled) { t('This invoice is cancelled.', L, y, { f: bold, color: VOID }); y -= 16; }

  const left: [string, string][] = [
    ['Bill to', inv.customerName],
    ...(inv.address ? [['Address', inv.address] as [string, string]] : []),
    ...(inv.phone ? [['Phone', inv.phone] as [string, string]] : []),
  ];
  const mid = (L + R) / 2;
  let yl = y;
  for (const [k, v] of left) { t(k, L, yl, { size: 9, color: MUTED }); for (const line of wrap(v, mid - L - 24 * MM)) { t(line, L + 20 * MM, yl); yl -= 12; } }
  t('Invoice date', mid + 4 * MM, y, { size: 9, color: MUTED }); t(longDate(inv.invoiceDate), mid + 30 * MM, y);
  y = Math.min(yl, y - 12) - 10;

  const cDate = R - 45 * MM, cDesc = L + 12 * MM;
  t('No', L, y, { f: bold }); t('Description', cDesc, y, { f: bold }); t('Date', cDate, y, { f: bold }); t('Amount', R, y, { f: bold, right: true });
  y -= 5; rule(y); y -= 14;
  inv.lines.forEach((l, i) => {
    const desc = wrap(l.description, cDate - cDesc - 4 * MM);
    room(12 * desc.length + 6);
    t(String(i + 1), L, y); t(longDate(l.day), cDate, y); t(ringgit(l.amountSen), R, y, { right: true });
    for (const line of desc) { t(line, cDesc, y); y -= 12; }
    y -= 2;
  });
  rule(y + 4); y -= 10;
  room(60);
  t('Total', L, y, { f: bold }); t(ringgit(inv.totalSen), R, y, { f: bold, right: true }); y -= 14;
  const paid = inv.payments.filter(p => p.receiptStatus !== 'CANCELLED');
  for (const p of paid) {
    room(14);
    const label = `Paid ${longDate(p.paidAt)}, ${METHOD[p.method] ?? p.method}${p.receiptNo && p.receiptStatus === 'FORMAL' ? ` (${p.receiptNo})` : ''}`;
    t(label, L, y, { color: MUTED }); t(`- ${ringgit(p.amountSen)}`, R, y, { right: true, color: MUTED }); y -= 13;
  }
  if (paid.length) { t('Balance due', L, y, { f: bold }); t(ringgit(inv.outstandingSen), R, y, { f: bold, right: true }); y -= 14; }

  for (const p of doc.getPages()) {
    p.drawText('This document was generated by computer.', { x: L, y: 12 * MM, size: 8, font, color: MUTED });
    if (cancelled) p.drawText('CANCELLED', { x: W / 2 - 170, y: H / 2 - 30, size: 80, font: bold, color: VOID, opacity: 0.12 });
  }
  return doc.save();
}
