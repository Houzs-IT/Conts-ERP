// ----------------------------------------------------------------------------
// general-receipt-pdf — the Official Receipt of a receipt raised on the Receipts
// page (/scm/receipts, the TC-OR numbers: money that is not a customer's order
// payment). Chew, 4 Dec 2026: the customer's official receipt (receipt-pdf.ts),
// without the address, without a sales order under PAYMENT DETAILS and without
// a Ref No. column.
//
// The same A5 landscape half sheet: the company letterhead with OFFICIAL
// RECEIPT, the OR number and date; RECEIVED FROM (the payer) beside PAYMENT
// DETAILS (paid on, the account it went into, the unit or project it is for); one row per line of the receipt
// with its amount; AMOUNT RECEIVED over a double rule; the amount in words; the
// computer-generated note. A void receipt prints CANCELLED across it.
// ----------------------------------------------------------------------------

import {
  DOC_TABLE_HEAD_STYLES, DOC_TABLE_STYLES, drawHeader, drawInfoColumns, deliverPdf, ensurePdfCjkFont,
  amountInWordsMyr, fmtRm, fmtDocDate, safeName, type PdfAction,
} from './pdf-common';
import { PDF_COMPRESS } from './pdf-options';
import { COMPUTER_GENERATED_NOTE } from './receipt-pdf';

export type GeneralReceiptPdfData = {
  receipt_number: string;
  receipt_date: string | null;
  payer_name: string | null;
  /** POSTED, or VOID / CANCELLED (printed with a CANCELLED watermark). */
  status: string;
  /** Where the money went, e.g. "HONG LEONG BANK" (the account's name, else its code). */
  money_account: string | null;
  /** The unit (or, without one, the project) the money is for, printed as Unit (chew, 4 Dec 2026); null prints none. */
  unit?: string | null;
  lines: Array<{ description: string | null; amount_sen: number }>;
  total_sen: number;
};

type JsPdf = import('jspdf').jsPDF;
type AutoTable = (doc: JsPdf, options: Record<string, unknown>) => void;

const isCancelled = (status: string): boolean => ['VOID', 'VOIDED', 'CANCELLED'].includes(status.trim().toUpperCase());

/** "TC-OR-2611-015-TAN HUI JING.pdf" */
export const generalReceiptFileName = (r: GeneralReceiptPdfData): string =>
  `${r.receipt_number}-${safeName(r.payer_name || 'receipt')}.pdf`;

/** The table's rows: one per line with an amount; a receipt with no lines prints one row for its total. */
export const generalReceiptRows = (r: GeneralReceiptPdfData): string[][] => {
  const lines = r.lines.filter((l) => l.amount_sen !== 0);
  if (lines.length === 0) return [['1', 'Payment received', fmtRm(r.total_sen)]];
  return lines.map((l, i) => [String(i + 1), (l.description ?? '').trim() || 'Payment received', fmtRm(l.amount_sen)]);
};

/** One receipt on the current page of an A5 landscape document. */
export function renderGeneralReceiptInto(doc: JsPdf, autoTable: AutoTable, r: GeneralReceiptPdfData): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;

  let y = drawHeader(doc, {
    docTitle: 'OFFICIAL RECEIPT',
    rightMeta: [
      { label: 'OR No', value: r.receipt_number },
      { label: 'Date', value: fmtDocDate(r.receipt_date) },
    ],
  });

  y = drawInfoColumns(doc, y,
    { title: 'RECEIVED FROM', rows: [['Name', r.payer_name || '—']] },
    {
      title: 'PAYMENT DETAILS',
      rows: [
        ['Paid on', fmtDocDate(r.receipt_date)],
        ['Received into', r.money_account || null],
        ['Unit', (r.unit ?? '').trim() || null],
      ],
    },
  );

  autoTable(doc, {
    startY: y,
    head: [['#', 'Description', 'Amount (RM)']],
    body: generalReceiptRows(r),
    theme: 'plain',
    styles: { ...DOC_TABLE_STYLES, fontSize: 9 },
    headStyles: DOC_TABLE_HEAD_STYLES,
    columnStyles: { 0: { cellWidth: 8, halign: 'right' }, 1: { cellWidth: 'auto' }, 2: { cellWidth: 40, halign: 'right' } },
    margin: { left: margin, right: margin },
  });
  let ty = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 5;

  const totalsX = pageW - margin - 86;
  doc.setDrawColor(0);
  doc.line(totalsX, ty - 2, pageW - margin, ty - 2);
  doc.line(totalsX, ty - 1.2, pageW - margin, ty - 1.2);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
  doc.text('AMOUNT RECEIVED', totalsX, ty + 4);
  doc.text(fmtRm(r.total_sen), pageW - margin, ty + 4, { align: 'right' });
  ty += 10;

  doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
  doc.text('RINGGIT (IN WORDS)', margin, ty);
  doc.setFont('helvetica', 'normal');
  doc.text(amountInWordsMyr(r.total_sen), margin, ty + 4, { maxWidth: pageW - margin * 2 });
  ty += 9;

  doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5);
  doc.text(COMPUTER_GENERATED_NOTE, pageW / 2, ty + 2, { align: 'center', maxWidth: pageW - margin * 2 });
  doc.setFont('helvetica', 'normal');

  if (isCancelled(r.status)) {
    doc.saveGraphicsState();
    doc.setGState(doc.GState({ opacity: 0.14 }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(48);
    doc.setTextColor(180, 30, 30);
    doc.text('CANCELLED', pageW / 2, pageH / 2, { align: 'center', angle: 25 });
    doc.restoreGraphicsState();
    doc.setTextColor(0, 0, 0);
  }
}

export async function generateGeneralReceiptPdf(r: GeneralReceiptPdfData, opts?: { action?: PdfAction }): Promise<void> {
  const [{ jsPDF }, autoTableModule] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const doc = new jsPDF({ ...PDF_COMPRESS, unit: 'mm', format: 'a5', orientation: 'landscape' });
  /* A Chinese payer name needs the font up front, or helvetica paints mojibake. */
  await ensurePdfCjkFont(doc, r);
  renderGeneralReceiptInto(doc, autoTableModule.default as unknown as AutoTable, r);
  deliverPdf(doc, generalReceiptFileName(r), opts?.action);
}
