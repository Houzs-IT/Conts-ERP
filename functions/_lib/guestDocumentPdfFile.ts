/**
 * The issued Invoice / Official Receipt as a real PDF file, drawn on the server from the same frozen snapshot as the
 * print page (guestDocumentPdf.ts renderDocument): the same title, numbers, parties, lines, totals, amount in words,
 * void mark and "Issued by" footer. GET /api/guest-documents/:id/pdf?format=pdf answers it; the AI Connector's get_pdf
 * and get_document return it (owner, 14 Dec 2026: a guest document comes back as a PDF, not HTML).
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import type { Snapshot } from './guestDocuments';
import { dayInMalaysia } from './format';
import { amountInWords } from './guestDocumentPdf';
import { longDate, ringgit } from './letterhead';
import { parsePhone, phone } from '../../src/lib/phone';
import { safe } from '../../src/lib/statementPdf';

const MM = 72 / 25.4, W = 210 * MM, H = 297 * MM, L = 15 * MM, R = W - 15 * MM;
const INK = rgb(0.08, 0.08, 0.08), MUTED = rgb(0.42, 0.41, 0.39), LINE = rgb(0.2, 0.2, 0.2), VOID = rgb(0.75, 0.1, 0.1);

export async function guestDocumentPdf(s: Snapshot, voided: { at: string; reason: string } | null): Promise<Uint8Array> {
  const receipt = s.docType === 'receipt';
  const title = receipt ? 'Official receipt' : 'Invoice';
  const doc = await PDFDocument.create();
  doc.setTitle(`${title} ${s.docNo}`);
  doc.setAuthor(safe(s.company.legalName));
  let page = doc.addPage([W, H]);
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const bold = await doc.embedFont(StandardFonts.TimesRomanBold);
  let y = H - 16 * MM;
  const t = (str: string, x: number, at: number, o: { size?: number; f?: PDFFont; right?: boolean; color?: typeof INK } = {}) => {
    const size = o.size ?? 10, f = o.f ?? font, txt = safe(String(str ?? '').replace(/[–—]/g, '-'));
    page.drawText(txt, { x: o.right ? x - f.widthOfTextAtSize(txt, size) : x, y: at, size, font: f, color: o.color ?? INK });
  };
  const rule = (at: number, thick = 0.8) => page.drawLine({ start: { x: L, y: at }, end: { x: R, y: at }, thickness: thick, color: LINE });
  /** Words wrapped to `width` points; returns the lines. */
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
  const room = (need: number) => { if (y - need < 20 * MM) { page = doc.addPage([W, H]); y = H - 16 * MM; } };

  // Letterhead, as the print page's: the company, its number, address and contact (phone in +60 form for guests).
  t(s.company.legalName.toUpperCase(), L, y, { size: 16, f: bold }); y -= 13;
  if (s.company.companyNumber) { t(`(${s.company.companyNumber})`, L, y, { size: 9 }); y -= 11; }
  for (const line of s.company.address.split('\n').filter(Boolean)) { t(line.toUpperCase(), L, y, { size: 9, f: bold }); y -= 10.5; }
  const contact = [phone(s.company.phone), s.company.email].filter(Boolean).join('  ');
  if (contact) { t(contact, L, y, { size: 9 }); y -= 10.5; }
  y -= 4; rule(y, 1.5); y -= 24;

  t(title.toUpperCase(), L, y, { size: 17, f: bold }); t(s.docNo, R, y, { size: 12, f: bold, right: true }); y -= 18;
  if (voided) {
    for (const line of wrap(`VOID. Voided on ${longDate(voided.at)}: ${voided.reason}. This number is not reused.`, R - L, 10, bold)) { t(line, L, y, { f: bold, color: VOID }); y -= 13; }
    y -= 4;
  }

  const left: [string, string][] = [
    [receipt ? 'Received from' : 'Bill to', s.guest.name],
    ...(s.guest.phone ? [['Phone', parsePhone(s.guest.phone)?.international ?? s.guest.phone] as [string, string]] : []),
    ...(s.guest.email ? [['Email', s.guest.email] as [string, string]] : []),
  ];
  const right: [string, string][] = [
    [receipt ? 'Receipt no' : 'Invoice no', s.docNo],
    ['Date', longDate(s.issuedAt)],
    ['Reservation', [s.booking.ref, s.booking.channelLabel].filter(Boolean).join(' / ')],
    ['Unit', s.booking.unit],
    ['Dates', `${longDate(s.booking.checkIn)} to ${longDate(s.booking.checkOut)} (${s.booking.nights} ${s.booking.nights === 1 ? 'night' : 'nights'})`],
  ];
  const mid = (L + R) / 2;
  let yl = y, yr = y;
  for (const [k, v] of left) { t(k, L, yl, { size: 9, color: MUTED }); for (const line of wrap(v, mid - L - 30 * MM)) { t(line, L + 28 * MM, yl); yl -= 12; } }
  for (const [k, v] of right) { t(k, mid + 4 * MM, yr, { size: 9, color: MUTED }); for (const line of wrap(v, R - mid - 32 * MM)) { t(line, mid + 30 * MM, yr); yr -= 12; } }
  y = Math.min(yl, yr) - 10;

  t('Description', L, y, { f: bold }); t('Amount', R, y, { f: bold, right: true }); y -= 5; rule(y); y -= 14;
  for (const l of s.lines) {
    room(30);
    t(l.label, L, y); t(ringgit(l.amount), R, y, { right: true }); y -= 12;
    if (l.sub) { t(l.sub, L + 3 * MM, y, { size: 8.5, color: MUTED }); y -= 11; }
  }
  y -= 2; rule(y); y -= 14;
  if (receipt) { t('Amount received', L, y, { f: bold }); t(ringgit(s.total), R, y, { f: bold, right: true }); y -= 14; }
  else {
    t('Total', L, y, { f: bold }); t(ringgit(s.total), R, y, { f: bold, right: true }); y -= 13;
    t('Paid to date', L, y, { color: MUTED }); t(ringgit(s.paidToDate), R, y, { right: true, color: MUTED }); y -= 13;
    t('Balance due', L, y, { f: bold }); t(ringgit(s.balance), R, y, { f: bold, right: true }); y -= 14;
  }
  y -= 8;
  const notes: { text: string; f: PDFFont }[] = [];
  if (receipt && s.payment) {
    notes.push({ text: amountInWords(s.total), f: bold });
    notes.push({ text: `Received on ${longDate(s.payment.receivedOn)}${s.payment.method ? ` by ${s.payment.method}` : ''}${s.payment.reference ? `, reference ${s.payment.reference}` : ''}. ${s.balance > 0 ? `Balance still due on this reservation: ${ringgit(s.balance)}.` : 'Nothing further is due on this reservation.'}`, f: font });
  } else {
    notes.push({ text: s.balance <= 0 ? 'This reservation is paid in full. Thank you.' : s.booking.checkIn > dayInMalaysia(s.issuedAt) ? `The balance of ${ringgit(s.balance)} is due before check-in.` : `The balance of ${ringgit(s.balance)} is due.`, f: font });
  }
  for (const n of notes) for (const line of wrap(n.text, R - L, 10, n.f)) { room(14); t(line, L, y, { f: n.f }); y -= 12.5; }

  for (const p of doc.getPages()) {
    p.drawText(safe(`Issued by ${s.issuedBy}`), { x: L, y: 12 * MM, size: 8, font, color: MUTED });
    if (voided) p.drawText('VOID', { x: W / 2 - 90, y: H / 2 - 40, size: 110, font: bold, color: VOID, opacity: 0.12 });
  }
  return doc.save();
}
