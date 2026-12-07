// ----------------------------------------------------------------------------
// receipt-pdf — the Official Receipt print (GL redesign item 9b; ported from
// Houzs ERP, the owner's Claude Design batch 5 §9: A5 landscape, half an A4
// sheet).
//
// One page, the shop-counter shape: the letterhead with OFFICIAL RECEIPT, the
// OR number and date on the right; RECEIVED FROM (the name, and the address,
// phone and e-mail when the caller has them; a The Conts receipt prints no
// phone) beside PAYMENT DETAILS (method,
// paid on, the sales order, who confirmed the money and when — or that the
// cash was received at the counter); one line `Payment for sales order <SO>`
// with its amount; AMOUNT RECEIVED over a double rule; the amount in words
// (the same amountInWordsMyr every money print here uses); Received by and
// the company chop — or, on a The Conts receipt, a line saying it is computer
// generated and needs neither. A CANCELLED receipt prints with a big diagonal watermark; a DRAFT one
// prints without, and without a status line (chew, 24 Nov 2026)
// — the salesperson can hand something over the moment the payment is keyed,
// and nobody can mistake it for the confirmed paper (draft 的可以打印,带 DRAFT
// 水印 — the owner's own design). A CANCELLED one prints CANCELLED, its reason
// under the payment.
//
// Conts: the letterhead is the brand of the order the money is for (The Conts
// or Dream Crafter, lib/renovation/brand-print.ts), the same one its sales
// order and invoice print under; the company letterhead when it has none.
//
// The SO page's payments table prints the same paper (one generator keeps the
// two identical).
// ----------------------------------------------------------------------------

import {
  DOC_TABLE_HEAD_STYLES, DOC_TABLE_STYLES, drawHeader, drawInfoColumns, deliverPdf, ensurePdfCjkFont,
  amountInWordsMyr, fmtRm, fmtDocDate, safeName, type PdfAction,
} from './pdf-common';
import { PAYMENT_METHOD_DEFAULT_LABELS } from '@2990s/shared/payment-methods';
import { PDF_COMPRESS } from './pdf-options';
import { brandPrintFor, type BrandPrint } from '../../../lib/renovation/brand-print';

export type ReceiptPdfData = {
  or_number: string;
  status: string;            // DRAFT | FORMAL | CANCELLED
  doc_no: string | null;
  customer_name: string | null;
  method: string | null;
  amount_sen: number;
  paid_at: string | null;
  issued_at: string | null;
  issued_by: string | null;
  cancel_reason?: string | null;
  /** RECEIVED FROM's other lines, when the caller has the customer's details. */
  address_lines?: string[] | null;
  phone?: string | null;
  email?: string | null;
  /** The sales order the payment is for, when doc_no is not one (a sales invoice's payment). */
  sales_order?: string | null;
  /** SOPAY or SIPAY: a sales invoice's payment keeps the invoice's id in doc_no — never an order number to print. */
  payment_source?: string | null;
  /** The order's (or invoice's) brand — the letterhead it prints under. */
  branding?: string | null;
  /** The sales invoice the money is for, when one exists (chew, 21 Nov 2026): printed beside the SO. The API may
      serve it as invoice_no or invoiceNo. */
  invoice_no?: string | null;
  invoiceNo?: string | null;
  /** The order's building and unit, printed as Unit under PAYMENT DETAILS (chew, 1 Dec 2026: not in the
      description, up top), and the instalment the money is for ("4TH PAYMENT (5%)"), printed first in the
      description (chew, 30 Nov 2026). */
  building?: string | null;
  unit_no?: string | null;
  instalment?: string | null;
  /** The payment's approval code, printed as Ref No. on a The Conts receipt (chew, 3 Dec 2026). */
  approval_code?: string | null;
};

/** "ASTRUM R-16-22": the order's building and unit, or null when it has neither. */
export const receiptUnit = (r: ReceiptPdfData): string | null =>
  [r.building, r.unit_no].map((x) => (x ?? '').trim()).filter(Boolean).join(' ') || null;

/** "4TH PAYMENT (5%) · Payment for sales order TC-SO-2611-044": the unit is printed above it, under PAYMENT DETAILS. */
export const receiptDescription = (r: ReceiptPdfData, order: string | null, forLine: string | null): string => {
  const what = order ? `Payment for sales order ${forLine}` : forLine ? `Payment for ${forLine}` : 'Payment received';
  return [(r.instalment ?? '').trim(), what].filter(Boolean).join(' · ');
};

const UNIT_FILE_NAME_MAX_LENGTH = 80;
const INSTALMENT_PERCENT = /\s*\(\d+(?:\.\d+)?%\)/g;

/** "3RD & 4TH" from "3RD PAYMENT (30%) & 4TH PAYMENT (5%) · RM74.95 advance paid": the payment terms alone, with no
    percent, no advance and no PAYMENT word (the file name adds its own); empty when there is none. */
const paymentTerms = (instalment: string | null | undefined): string =>
  (instalment ?? '').split(' · ')[0]!
    .split('&')
    .map((t) => t.replace(INSTALMENT_PERCENT, '').replace(/\s*\bPAYMENT\s*$/i, '').trim())
    .filter(Boolean)
    .join(' & ');

/** finance, 7 Dec 2026: "{PROJECT} {PAYMENT TERM} PAYMENT RECEIPT", e.g. "M ASTRA A-26-05 4TH PAYMENT RECEIPT.pdf". */
export const receiptFileName = (r: ReceiptPdfData): string => {
  const unit = receiptUnit(r);
  if (unit) {
    return `${safeName([unit, paymentTerms(r.instalment), 'PAYMENT RECEIPT'].filter(Boolean).join(' '), UNIT_FILE_NAME_MAX_LENGTH)}.pdf`;
  }
  const fileNo = r.status.toUpperCase() === 'DRAFT' ? `Receipt-${r.sales_order ?? (r.payment_source === 'SIPAY' ? '' : r.doc_no ?? '')}`.replace(/-$/, '') : r.or_number;
  return `${fileNo}-${safeName(r.customer_name ?? r.doc_no ?? 'receipt')}.pdf`;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The invoice the receipt is for: the row's own field, else a sales invoice payment's doc_no when it is the
    invoice's number (Conts stores the number there; an old row may hold the invoice's id — never printed). */
export const receiptInvoiceNo = (r: ReceiptPdfData): string | null => {
  const own = (r.invoice_no ?? r.invoiceNo ?? '').trim();
  if (own) return own;
  const doc = (r.doc_no ?? '').trim();
  return r.payment_source === 'SIPAY' && doc && !UUID_RE.test(doc) ? doc : null;
};

/** "TC-SO-2611-033 · Invoice TC-SI-2611-007", the SO alone without an invoice, the invoice alone without an SO. */
export const receiptForLine = (order: string | null, invoiceNo: string | null): string | null =>
  order && invoiceNo ? `${order} · Invoice ${invoiceNo}` : order ?? (invoiceNo ? `Invoice ${invoiceNo}` : null);

/* The SHARED method vocabulary — the same labels the payment rows render, so
   the receipt cannot call a method something the recording screen does not.
   The widened value type makes the miss (an unknown method string on an old
   row) visible to the compiler; noUncheckedIndexedAccess is off here. */
const labelOf: Record<string, string | undefined> = { ...PAYMENT_METHOD_DEFAULT_LABELS };
const methodLabel = (m: string | null): string => (m ? labelOf[m] ?? m : '—');

/* The Conts' receipts (chew, 3 Dec 2026) print this note instead of Received by and Company chop, and a Ref No. column;
   other brands keep the boxes and the three columns. */
export const COMPUTER_GENERATED_NOTE = 'This receipt is computer generated, no signature and chop needed.';
export const isTheContsReceipt = (r: ReceiptPdfData): boolean => (r.branding ?? '').trim().toLowerCase() === 'the conts';

/* The fact that says the money is real, as the design names it. */
const MONEY_SEEN = 'Confirmed';

type JsPdf = import('jspdf').jsPDF;
type AutoTable = (doc: JsPdf, options: Record<string, unknown>) => void;

/** Who saw the money and when — or the counter, for cash; nothing on a draft. */
const confirmedLine = (r: ReceiptPdfData): string | null => {
  const formal = r.status.toUpperCase() === 'FORMAL';
  if (!formal) return null;
  if (r.method === 'cash') return `Cash received at the counter${r.issued_at ? ` · ${fmtDocDate(r.issued_at)}` : ''}`;
  return r.issued_by ? `${r.issued_by}${r.issued_at ? ` · ${fmtDocDate(r.issued_at)}` : ''}` : null;
};

/** One receipt on the current page of an A5 landscape document. */
function renderReceiptInto(doc: JsPdf, autoTable: AutoTable, r: ReceiptPdfData, brand: BrandPrint | null = null): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const status = r.status.toUpperCase();
  const order = r.sales_order ?? (r.payment_source === 'SIPAY' ? null : r.doc_no);
  const forLine = receiptForLine(order, receiptInvoiceNo(r));

  let y = drawHeader(doc, {
    docTitle: 'OFFICIAL RECEIPT',
    /* No number until finance confirms the money (chew, 24 Nov 2026): the draft's number is not the one the customer
       will keep, so a receipt of unconfirmed money carries none. */
    rightMeta: [
      ...(status === 'DRAFT' ? [] : [{ label: 'OR No', value: r.or_number }]),
      { label: 'Date', value: fmtDocDate(r.paid_at) },
    ],
    ...(brand ? { name: brand.name, logo: brand.logo, ...(brand.lines.length ? { lines: brand.lines } : {}) } : {}),
  });

  y = drawInfoColumns(doc, y,
    {
      title: 'RECEIVED FROM',
      rows: [
        ['Name', r.customer_name || '—'],
        ...(r.address_lines ?? []).map((line, i): [string, string] => [i === 0 ? 'Address' : ' ', line]),
        /* No phone on a The Conts receipt (chew, 3 Dec 2026); other brands keep it. */
        ['Phone', isTheContsReceipt(r) ? null : r.phone ?? null],
        ['Email', r.email ?? null],
      ],
    },
    {
      title: 'PAYMENT DETAILS',
      rows: [
        ['Method', methodLabel(r.method)],
        ['Paid on', fmtDocDate(r.paid_at)],
        /* The order and its invoice on lines of their own (chew, 21 Nov 2026); no invoice yet, no Invoice line. */
        ['Sales order', order || null],
        /* The unit the order is for, here rather than in the description (chew, 1 Dec 2026). */
        ['Unit', receiptUnit(r)],
        ['Invoice', receiptInvoiceNo(r)],
        [MONEY_SEEN, confirmedLine(r)],
        /* No status for the customer (chew, 24 Nov 2026): a receipt of money not confirmed yet reads as any other.
           Only a cancelled one says so, with why. */
        ['Status', status === 'CANCELLED' ? `Cancelled · ${r.cancel_reason || 'its payment changed'}` : null],
      ],
    },
  );

  /* A The Conts receipt has a Ref No. column between Description and Amount: the payment's approval code (chew,
     3 Dec 2026). The cells' thin borders draw the line between each column. */
  const withRef = isTheContsReceipt(r);
  autoTable(doc, {
    startY: y,
    head: [withRef ? ['#', 'Description', 'Ref No.', 'Amount (RM)'] : ['#', 'Description', 'Amount (RM)']],
    body: [withRef
      ? ['1', receiptDescription(r, order, forLine), (r.approval_code ?? '').trim() || '—', fmtRm(r.amount_sen)]
      : ['1', receiptDescription(r, order, forLine), fmtRm(r.amount_sen)]],
    theme: 'plain',
    styles: { ...DOC_TABLE_STYLES, fontSize: 9 },
    headStyles: DOC_TABLE_HEAD_STYLES,
    columnStyles: withRef
      ? { 0: { cellWidth: 8, halign: 'right' }, 1: { cellWidth: 'auto' }, 2: { cellWidth: 32 }, 3: { cellWidth: 32, halign: 'right' } }
      : { 0: { cellWidth: 8, halign: 'right' }, 1: { cellWidth: 'auto' }, 2: { cellWidth: 40, halign: 'right' } },
    margin: { left: margin, right: margin },
  });
  let ty = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 5;

  /* AMOUNT RECEIVED over a double rule — the figure the paper is for. */
  const totalsX = pageW - margin - 86;
  doc.setDrawColor(0);
  doc.line(totalsX, ty - 2, pageW - margin, ty - 2);
  doc.line(totalsX, ty - 1.2, pageW - margin, ty - 1.2);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(12);
  doc.text('AMOUNT RECEIVED', totalsX, ty + 4);
  doc.text(fmtRm(r.amount_sen), pageW - margin, ty + 4, { align: 'right' });
  ty += 10;

  doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
  doc.text('RINGGIT (IN WORDS)', margin, ty);
  doc.setFont('helvetica', 'normal');
  doc.text(amountInWordsMyr(r.amount_sen), margin, ty + 4, { maxWidth: pageW - margin * 2 });
  ty += 9;

  /* A The Conts receipt needs no signature or chop (chew, 3 Dec 2026): one centred line says so, in place of the boxes. */
  if (isTheContsReceipt(r)) {
    doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5);
    doc.text(COMPUTER_GENERATED_NOTE, pageW / 2, ty + 2, { align: 'center', maxWidth: pageW - margin * 2 });
    doc.setFont('helvetica', 'normal');
  } else {
  /* Received by and the company chop, straight after — sized to what is left
     of the half sheet, so a long address never pushes them off the page. */
  const boxH = Math.max(12, Math.min(20, pageH - 8 - (ty + 2)));
  const boxW = (pageW - margin * 2) / 2 - 5;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
  doc.text('Received by', margin, ty);
  doc.text('Company chop', pageW / 2 + 5, ty);
  doc.setLineDashPattern([1.5, 1.5], 0);
  doc.setDrawColor(120);
  doc.rect(margin, ty + 2, boxW, boxH);
  doc.rect(pageW / 2 + 5, ty + 2, boxW, boxH);
  doc.setLineDashPattern([], 0);
  }

  /* The watermark LAST, over everything: a cancelled receipt must read as cancelled from across the counter. A draft
     prints without one and without a status (chew, 24 Nov 2026). */
  if (status === 'CANCELLED') {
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

const tools = async (): Promise<{ doc: JsPdf; autoTable: AutoTable }> => {
  const [{ jsPDF }, autoTableModule] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  return { doc: new jsPDF({ ...PDF_COMPRESS, unit: 'mm', format: 'a5', orientation: 'landscape' }), autoTable: autoTableModule.default as unknown as AutoTable };
};

export async function generateReceiptPdf(r: ReceiptPdfData, opts?: { action?: PdfAction }): Promise<void> {
  const [{ doc, autoTable }, brand] = await Promise.all([tools(), brandPrintFor(r.branding)]);
  /* A Chinese name or address needs the font up front, or helvetica paints mojibake. */
  await ensurePdfCjkFont(doc, r);
  renderReceiptInto(doc, autoTable, r, brand);
  deliverPdf(doc, receiptFileName(r), opts?.action);
}

/** For tests and samples: draw one receipt onto a given document. */
export { renderReceiptInto };
