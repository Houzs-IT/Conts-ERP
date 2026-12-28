import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  DOC_TABLE_HEAD_STYLES, DOC_TABLE_STYLES, deliverPdf, drawHeader, ensurePdfCjkFont, fmtDocStamp, type PdfAction,
} from './pdf-common';
import { fmtSenPlain } from '../../shared/format';
import { sheetText, type ReportSheet, type SheetRow, type SheetRowKind, type SheetTable } from './report-sheet';

export type PrintedColumn = { label: string; cols: number[]; edge: boolean };

export const printedColumns = (t: SheetTable): PrintedColumn[] => {
  const out: PrintedColumn[] = [];
  t.columns.forEach((c, i) => {
    if (c.beside && out.length > 0) {
      const last = out[out.length - 1];
      last.cols.push(i);
      if (c.edge) last.edge = true;
      return;
    }
    out.push({ label: c.label, cols: [i], edge: Boolean(c.edge) });
  });
  return out;
};

export function printedTable(t: SheetTable, fmt: (sen: number) => string = fmtSenPlain): { head: string[]; body: string[][]; beside: Array<Array<string | null>>; printed: PrintedColumn[] } {
  const printed = printedColumns(t);
  const head = [t.title ?? '', ...printed.map((p) => p.label)];
  const cellText = (r: SheetRow, ci: number): string => sheetText(t.columns[ci]!, r.cells[ci] ?? null, fmt);
  const body = t.rows.map((r) => [r.label, ...printed.map((p) => (r.cells.length === 0 ? '' : cellText(r, p.cols[0]!)))]);
  const beside = t.rows.map((r) => [null, ...printed.map((p) => (r.cells.length === 0 || p.cols.length < 2 ? null : cellText(r, p.cols[1]!)))]);
  return { head, body, beside, printed };
}

export type PrintedStyle = { bold: boolean; italic: boolean; soft: boolean; fill: [number, number, number] | null; rule: number };

export const printedStyle = (kind: SheetRowKind): PrintedStyle => {
  switch (kind) {
    case 'block': return { bold: true, italic: false, soft: false, fill: null, rule: 0 };
    case 'category': return { bold: true, italic: false, soft: false, fill: null, rule: 0 };
    case 'unassigned': return { bold: false, italic: true, soft: true, fill: null, rule: 0 };
    case 'total': return { bold: true, italic: false, soft: false, fill: [236, 238, 234], rule: 0.2 };
    case 'net': return { bold: true, italic: false, soft: false, fill: [227, 230, 224], rule: 0.4 };
    default: return { bold: false, italic: false, soft: false, fill: null, rule: 0 };
  }
};

export type PrintedPage = { format: 'a4' | 'a3'; orientation: 'portrait' | 'landscape'; fontSize: number; labelW: number };
export const pageFor = (sheet: ReportSheet): PrintedPage => {
  const own = sheet.tables.filter((t) => !t.side);
  const widest = Math.max(0, ...own.map((t) => printedColumns(t).length));
  const most = own.some((t) => t.columns.some((c) => c.beside)) ? 7 : 8;
  if (widest <= 4) return { format: 'a4', orientation: 'portrait', fontSize: 8.5, labelW: Math.max(55, Math.min(110, 182 - widest * 30)) };
  if (widest <= most) return { format: 'a4', orientation: 'landscape', fontSize: 7, labelW: 80 };
  return { format: 'a3', orientation: 'landscape', fontSize: 6.5, labelW: 70 };
};
export const isLandscape = (sheet: ReportSheet): boolean => pageFor(sheet).orientation === 'landscape';

export const sideFit = (t: SheetTable, page: PrintedPage, avail: number): { fontSize: number; labelW: number; figureW: number } => {
  const n = Math.max(1, printedColumns(t).length);
  const figureW = Math.min(38, (avail - 42) / n);
  return { fontSize: n > 4 ? Math.min(7, page.fontSize) : page.fontSize, labelW: avail - n * figureW, figureW };
};

export const columnRoom = (page: PrintedPage, avail: number, need: number[]): { labelW: number; figureW?: number } => {
  const n = need.length;
  const sideways = page.orientation === 'landscape' && n > 0;
  const figures = sideways ? n * Math.max(...need) : need.reduce((sum, w) => sum + w, 0);
  const labelW = Math.max(45, Math.min(page.labelW, avail - figures));
  return sideways ? { labelW, figureW: (avail - labelW) / n } : { labelW };
};

type Lines = { top: number; right: number; bottom: number; left: number };
const lines = (over: Partial<Lines>): Lines => ({ top: 0, right: 0, bottom: 0, left: 0, ...over });

const K = 72 / 25.4;
const BASELINE = 2 - 1.15;

export async function generateReportPdf(sheet: ReportSheet, opts: { fileName: string; action?: PdfAction }): Promise<void> {
  const page = pageFor(sheet);
  const doc = new jsPDF({ unit: 'mm', format: page.format, orientation: page.orientation });
  await ensurePdfCjkFont(doc, { title: sheet.title, subtitle: sheet.subtitle, meta: sheet.meta, tables: sheet.tables, notes: sheet.notes ?? [] });
  const fmt = sheet.fmt ?? fmtSenPlain;
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  const avail = pageW - margin * 2;
  const pctFont = page.fontSize - 1.5;
  const widest = (texts: Array<string | null | undefined>, size: number): number => {
    doc.setFont('helvetica', 'bold'); doc.setFontSize(size);
    return Math.max(0, ...texts.map((x) => (x ? doc.getTextWidth(x) : 0)));
  };
  let y = drawHeader(doc, {
    docTitle: sheet.title.toUpperCase(),
    rightMeta: [...sheet.meta, { label: 'Printed', value: fmtDocStamp() }],
  });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(90);
  doc.text(sheet.subtitle, margin, y + 2, { maxWidth: avail });
  doc.setTextColor(0);
  y += 7;

  for (const t of sheet.tables) {
    const p = printedTable(t, fmt);
    const fit = t.side ? sideFit(t, page, avail) : null;
    const fontSize = fit ? fit.fontSize : page.fontSize;
    const slots = p.printed.map((c, i) => (c.cols.length > 1 ? Math.max(page.fontSize * 1.05, widest(p.beside.map((r) => r[i + 1]), pctFont) + 0.8) : 0));
    const { labelW, figureW } = fit ?? columnRoom(page, avail, slots.map((slot, i) => widest(p.body.map((r) => r[i + 1]), fontSize) + slot + 3));
    autoTable(doc, {
      startY: y,
      head: [p.head],
      body: p.body,
      theme: 'plain',
      rowPageBreak: 'avoid',
      styles: { ...DOC_TABLE_STYLES, fontSize, cellPadding: { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 } },
      headStyles: { ...DOC_TABLE_HEAD_STYLES, halign: 'right' },
      columnStyles: {
        0: { cellWidth: labelW, halign: 'left' },
        ...Object.fromEntries(p.printed.map((_, i) => [i + 1, { halign: 'right' as const, ...(figureW ? { cellWidth: figureW } : {}) }])),
      },
      margin: { left: margin, right: margin },
      didParseCell: (data) => {
        const pc = data.column.index > 0 ? p.printed[data.column.index - 1] : null;
        if (data.section === 'head') {
          if (data.column.index === 0) data.cell.styles.halign = 'left';
          return;
        }
        const row = t.rows.at(data.row.index);
        if (!row) return;
        const s = printedStyle(row.kind);
        if (s.bold) data.cell.styles.fontStyle = 'bold';
        if (s.italic) data.cell.styles.fontStyle = 'italic';
        if (s.soft) data.cell.styles.textColor = 120;
        if (s.fill) data.cell.styles.fillColor = s.fill;
        const edge = pc?.edge ? { right: 0.4 } : {};
        if (s.rule > 0 || pc?.edge) data.cell.styles.lineWidth = lines({ top: s.rule, ...edge });
        if (data.column.index === 0) {
          data.cell.styles.cellPadding = { top: row.kind === 'block' ? 3.5 : 1.2, bottom: 1.2, left: 1.5 + 3 * row.depth, right: 1.5 };
        } else if (pc && pc.cols.length > 1) {
          data.cell.styles.cellPadding = { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 + slots[data.column.index - 1]! };
        }
      },
      didDrawCell: (data) => {
        if (data.section !== 'body' || data.column.index === 0) return;
        const text = p.beside.at(data.row.index)?.[data.column.index];
        const row = t.rows.at(data.row.index);
        if (!text || !row) return;
        const s = printedStyle(row.kind);
        const baseline = data.cell.y + data.cell.padding('top') + (page.fontSize / K) * BASELINE;
        doc.setFont('helvetica', s.bold ? 'bold' : 'normal');
        doc.setFontSize(pctFont);
        doc.setTextColor(s.soft ? 150 : 110);
        doc.text(text, data.cell.x + data.cell.width - 1.5, baseline, { align: 'right' });
        doc.setTextColor(0);
        doc.setFontSize(page.fontSize);
      },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 6;
  }

  if (sheet.notes && sheet.notes.length > 0) {
    doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(90);
    for (const note of sheet.notes) {
      const wrapped = doc.splitTextToSize(`• ${note}`, avail) as string[];
      if (y + wrapped.length * 4 > doc.internal.pageSize.getHeight() - margin) { doc.addPage(); y = margin; }
      doc.text(wrapped, margin, y);
      y += wrapped.length * 4 + 1.5;
    }
    doc.setTextColor(0);
  }
  deliverPdf(doc, opts.fileName, opts.action ?? 'preview');
}
