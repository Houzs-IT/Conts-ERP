import { formatPhone } from '@2990s/shared/phone';
import { docPageLabel,
  DOC_TABLE_HEAD_STYLES, DOC_TABLE_STYLES, drawHeader, drawInfoColumns, drawPaymentDetails, drawSignatureBoxes,
  deliverPdf, deliverPdfBlob, ensurePdfCjkFont, amountInWordsMyr, fmtRm, fmtDocDate, safeName, type PdfAction,
} from './pdf-common';
import { billToBlock } from './pdf-party-blocks';
import { orderAddressLines, type OrderAddressFields } from './order-address';
import { PAYMENT_METHOD_DEFAULT_LABELS } from './payment-methods';
import { PDF_COMPRESS } from './pdf-options';
import { stampWatermark } from '../../../lib/renovation/doc-watermark';
import { brandPrintFor, customerPaymentText, type BrandPrint } from '../../../lib/renovation/brand-print';

export type DepositInvoiceOrder = OrderAddressFields & {
  phone: string | null;
  email: string | null;
  total_sen: number | null;
  paid_to_date_sen: number | null;
  branding?: string | null;
};

export type DepositInvoicePdfData = {
  di_number: string;
  status: string;
  invoice_date: string;
  party_name: string | null;
  party_code: string | null;
  so_doc_no: string;
  method: string | null;
  amount_sen: number;
  je_no: string | null;
  credit_note_number?: string | null;
  cancel_reason?: string | null;
  order?: DepositInvoiceOrder | null;
};

const labelOf: Record<string, string | undefined> = { ...PAYMENT_METHOD_DEFAULT_LABELS };
const methodLabel = (m: string | null): string => (m ? labelOf[m] ?? m : '—');
const printableCode = (code: string | null): string | null =>
  code && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code) ? code : null;

type JsPdf = import('jspdf').jsPDF;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AutoTable = any;

export async function renderDepositInvoiceInto(doc: JsPdf, autoTable: AutoTable, d: DepositInvoicePdfData): Promise<void> {
  await ensurePdfCjkFont(doc, d);
  const startPage = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 14;
  const o = d.order ?? null;
  const brand: BrandPrint | null = await brandPrintFor(o?.branding);

  let y = drawHeader(doc, {
    docTitle: 'DEPOSIT INVOICE',
    rightMeta: [
      { label: 'DI No', value: d.di_number },
      { label: 'Date', value: fmtDocDate(d.invoice_date) },
    ],
    ...(brand ? { name: brand.name, logo: brand.logo, ...(brand.lines.length ? { lines: brand.lines } : {}) } : {}),
  });

  y = drawInfoColumns(doc, y,
    billToBlock({
      name: d.party_name ?? '—',
      code: printableCode(d.party_code),
      address: o ? orderAddressLines(o).join(', ') : null,
      phone: o?.phone ? formatPhone(o.phone) : null,
      email: o?.email ?? null,
    }),
    {
      title: 'INVOICE DETAILS',
      rows: [
        ['DI No', d.di_number],
        ['SO Ref', d.so_doc_no],
        ['Date', fmtDocDate(d.invoice_date)],
        ['Paid by', methodLabel(d.method)],
        ['Status', d.status === 'CANCELLED' ? 'Cancelled' : 'Issued'],
        ['Closed by', d.credit_note_number ? `Credit note ${d.credit_note_number}` : null],
      ],
    },
  );

  autoTable(doc, {
    startY: y,
    head: [['#', 'Description', 'Amount']],
    body: [['1', `Deposit for sales order ${d.so_doc_no} · paid by ${methodLabel(d.method)} on ${fmtDocDate(d.invoice_date)}`, fmtRm(d.amount_sen)]],
    theme: 'plain',
    styles: { ...DOC_TABLE_STYLES, fontSize: 8.5 },
    headStyles: DOC_TABLE_HEAD_STYLES,
    columnStyles: { 0: { cellWidth: 8, halign: 'right' }, 1: { cellWidth: 140 }, 2: { cellWidth: 34, halign: 'right' } },
    margin: { left: margin, right: margin },
  });
  let ty = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 6;

  const totalsX = pageW - margin - 70;
  const row = (label: string, value: string, at: number, bold = false) => {
    doc.setFont('helvetica', bold ? 'bold' : 'normal');
    doc.text(label, totalsX, at);
    doc.text(value, pageW - margin, at, { align: 'right' });
  };
  doc.setFontSize(11);
  row('TOTAL', fmtRm(d.amount_sen), ty + 2, true);
  ty += 7;
  doc.setFontSize(9);
  row('Deposit received', `- ${fmtRm(d.amount_sen)}`, ty); ty += 5;
  doc.setDrawColor(0); doc.line(totalsX, ty - 3, pageW - margin, ty - 3);
  doc.setFontSize(10);
  row('BALANCE DUE', fmtRm(0), ty + 1, true);
  ty += 8;
  doc.setFontSize(9); doc.setTextColor(90);
  if (o?.total_sen != null) { row('Order total', fmtRm(o.total_sen), ty); ty += 4.5; }
  if (o?.paid_to_date_sen != null) {
    row('Paid to date (this order)', fmtRm(o.paid_to_date_sen), ty); ty += 4.5;
    if (o.total_sen != null) { row('Balance on order', fmtRm(o.total_sen - o.paid_to_date_sen), ty, true); ty += 4.5; }
  }
  doc.setTextColor(0);
  ty += 5;

  doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
  doc.text('RINGGIT (IN WORDS)', margin, ty);
  doc.setFont('helvetica', 'normal');
  doc.text(amountInWordsMyr(d.amount_sen), margin, ty + 5, { maxWidth: pageW - margin * 2 });
  ty += 12;

  /* Where the customer pays: the brand's bank line, else the CUSTOMER set from Settings › Branding; blank prints nothing. */
  ty = drawPaymentDetails(doc, ty, customerPaymentText(brand), margin);

  const cancelled = d.status === 'CANCELLED';
  const note = cancelled ? `Cancelled · ${d.cancel_reason || 'its payment changed'}`
    : d.credit_note_number ? `Closed by credit note ${d.credit_note_number} at the final invoice`
      : `This deposit is deducted from the final invoice of sales order ${d.so_doc_no}.`;
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
  doc.text('NOTE', margin, ty + 2);
  doc.setFont('helvetica', 'normal');
  if (cancelled) doc.setTextColor(180, 30, 30);
  doc.text(note, margin, ty + 6, { maxWidth: pageW - margin * 2 });
  doc.setTextColor(0);

  drawSignatureBoxes(doc, ty + 12, 'Issued by', 'Company chop');

  if (cancelled) {
    doc.saveGraphicsState();
    doc.setGState(doc.GState({ opacity: 0.14 }));
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(96);
    doc.setTextColor(180, 30, 30);
    doc.text('VOID', pageW / 2, pageH / 2, { align: 'center', angle: 30 });
    doc.restoreGraphicsState();
    doc.setTextColor(0, 0, 0);
  }

  const pageCount = doc.getNumberOfPages();
  for (let p = startPage; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(110);
    doc.text(d.di_number, margin, pageH - 7);
    doc.text(docPageLabel(p, startPage, pageCount), pageW - margin, pageH - 7, { align: 'right' });
    doc.setTextColor(0);
  }
}

const tools = async (): Promise<{ doc: JsPdf; autoTable: AutoTable }> => {
  const [{ jsPDF }, autoTable] = await Promise.all([import('jspdf'), import('jspdf-autotable').then((m) => m.default)]);
  return { doc: new jsPDF({ ...PDF_COMPRESS, unit: 'mm', format: 'a4', orientation: 'portrait' }), autoTable };
};

const fileNameOf = (d: DepositInvoicePdfData): string => `${d.di_number}-${safeName(d.party_name ?? d.so_doc_no)}.pdf`;

export async function generateDepositInvoicePdf(d: DepositInvoicePdfData, opts?: { action?: PdfAction }): Promise<void> {
  const { doc, autoTable } = await tools();
  await renderDepositInvoiceInto(doc, autoTable, d);
  deliverPdf(doc, fileNameOf(d), opts?.action);
}

export async function depositInvoicePdfBlob(d: DepositInvoicePdfData): Promise<Blob> {
  const { doc, autoTable } = await tools();
  await renderDepositInvoiceInto(doc, autoTable, d);
  stampWatermark(doc);
  return doc.output('blob');
}

export async function generateDepositInvoicesPdf(list: DepositInvoicePdfData[], opts?: { action?: PdfAction }): Promise<void> {
  if (list.length === 0) return;
  const { doc, autoTable } = await tools();
  for (let i = 0; i < list.length; i += 1) {
    if (i > 0) doc.addPage('a4', 'portrait');
    await renderDepositInvoiceInto(doc, autoTable, list[i]!);
  }
  stampWatermark(doc);
  deliverPdfBlob(doc.output('blob'), 'deposit-invoices.pdf', opts?.action ?? 'save');
}
