import {
  DOC_TABLE_HEAD_STYLES, DOC_TABLE_STYLES, drawHeader, drawInfoColumns, deliverPdf, ensurePdfCjkFont,
  amountInWordsMyr, fmtRm, fmtDocDate, safeName, type PdfAction,
} from './pdf-common';
import { PAYMENT_METHOD_DEFAULT_LABELS } from '@2990s/shared/payment-methods';
import { PDF_COMPRESS } from './pdf-options';
import { brandPrintFor, type BrandPrint } from '../../../lib/renovation/brand-print';

export type ReceiptPdfData = {
  or_number: string;
  status: string;
  doc_no: string | null;
  customer_name: string | null;
  method: string | null;
  amount_sen: number;
  paid_at: string | null;
  issued_at: string | null;
  issued_by: string | null;
  cancel_reason?: string | null;
  address_lines?: string[] | null;
  phone?: string | null;
  email?: string | null;
  sales_order?: string | null;
  payment_source?: string | null;
  branding?: string | null;
  invoice_no?: string | null;
  invoiceNo?: string | null;
  building?: string | null;
  unit_no?: string | null;
  instalment?: string | null;
  approval_code?: string | null;
};

export const receiptUnit = (r: ReceiptPdfData): string | null =>
  [r.building, r.unit_no].map((x) => (x ?? '').trim()).filter(Boolean).join(' ') || null;

export const receiptDescription = (r: ReceiptPdfData, order: string | null, forLine: string | null): string => {
  const what = order ? `Payment for sales order ${forLine}` : forLine ? `Payment for ${forLine}` : 'Payment received';
  return [(r.instalment ?? '').trim(), what].filter(Boolean).join(' · ');
};

const UNIT_FILE_NAME_MAX_LENGTH = 80;
const INSTALMENT_PERCENT = /\s*\(\d+(?:\.\d+)?%\)/g;

const paymentTerms = (instalment: string | null | undefined): string =>
  (instalment ?? '').split(' · ')[0]!
    .split('&')
    .map((t) => t.replace(INSTALMENT_PERCENT, '').replace(/\s*\bPAYMENT\s*$/i, '').trim())
    .filter(Boolean)
    .join(' & ');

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

export const receiptForLine = (order: string | null, invoiceNo: string | null): string | null =>
  order && invoiceNo ? `${order} · Invoice ${invoiceNo}` : order ?? (invoiceNo ? `Invoice ${invoiceNo}` : null);

const labelOf: Record<string, string | undefined> = { ...PAYMENT_METHOD_DEFAULT_LABELS };
const methodLabel = (m: string | null): string => (m ? labelOf[m] ?? m : '—');

export const COMPUTER_GENERATED_NOTE = 'This receipt is computer generated, no signature and chop needed.';
export const isTheContsReceipt = (r: ReceiptPdfData): boolean => (r.branding ?? '').trim().toLowerCase() === 'the conts';

const MONEY_SEEN = 'Confirmed';

type JsPdf = import('jspdf').jsPDF;
type AutoTable = (doc: JsPdf, options: Record<string, unknown>) => void;

const confirmedLine = (r: ReceiptPdfData): string | null => {
  const formal = r.status.toUpperCase() === 'FORMAL';
  if (!formal) return null;
  if (r.method === 'cash') return `Cash received at the counter${r.issued_at ? ` · ${fmtDocDate(r.issued_at)}` : ''}`;
  return r.issued_by ? `${r.issued_by}${r.issued_at ? ` · ${fmtDocDate(r.issued_at)}` : ''}` : null;
};

function renderReceiptInto(doc: JsPdf, autoTable: AutoTable, r: ReceiptPdfData, brand: BrandPrint | null = null): void {
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const status = r.status.toUpperCase();
  const order = r.sales_order ?? (r.payment_source === 'SIPAY' ? null : r.doc_no);
  const forLine = receiptForLine(order, receiptInvoiceNo(r));

  let y = drawHeader(doc, {
    docTitle: 'OFFICIAL RECEIPT',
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
        ['Phone', isTheContsReceipt(r) ? null : r.phone ?? null],
        ['Email', r.email ?? null],
      ],
    },
    {
      title: 'PAYMENT DETAILS',
      rows: [
        ['Method', methodLabel(r.method)],
        ['Paid on', fmtDocDate(r.paid_at)],
        ['Sales order', order || null],
        ['Unit', receiptUnit(r)],
        ['Invoice', receiptInvoiceNo(r)],
        [MONEY_SEEN, confirmedLine(r)],
        ['Status', status === 'CANCELLED' ? `Cancelled · ${r.cancel_reason || 'its payment changed'}` : null],
      ],
    },
  );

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

  if (isTheContsReceipt(r)) {
    doc.setFont('helvetica', 'italic'); doc.setFontSize(8.5);
    doc.text(COMPUTER_GENERATED_NOTE, pageW / 2, ty + 2, { align: 'center', maxWidth: pageW - margin * 2 });
    doc.setFont('helvetica', 'normal');
  } else {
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
  await ensurePdfCjkFont(doc, r);
  renderReceiptInto(doc, autoTable, r, brand);
  deliverPdf(doc, receiptFileName(r), opts?.action);
}

export { renderReceiptInto };
