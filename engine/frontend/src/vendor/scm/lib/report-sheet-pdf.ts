// ----------------------------------------------------------------------------
// report-sheet-pdf — a Finance report's sheet on paper, the way the screen
// draws it (owner 2026-09-19: export 出来 … pdf 不好看，就应该和原本的一样): the
// shared letterhead, the title and period, the same columns and rows — a
// block title bold, a category bold, an account row indented by its depth,
// an unassigned row italic, a total row shaded with a rule above, a
// subtotal (net) row shaded darker with a heavier rule — the screen's own
// shades. On By month a % that rides beside its amount prints BESIDE it in
// the same cell, small and grey, exactly as the screen has it (owner
// 2026-09-20: 百分比应该在数字旁边而不是下面). The paper grows with the table
// rather than the type shrinking: portrait A4 for a narrow statement,
// landscape A4 past four figure columns, landscape A3 past eight — so 累计
// and twelve months read at the same size as six.
// ----------------------------------------------------------------------------

import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  DOC_TABLE_HEAD_STYLES, DOC_TABLE_STYLES, deliverPdf, drawHeader, ensurePdfCjkFont, fmtDocStamp, type PdfAction,
} from './pdf-common';
import { headerRuns } from '../../../components/dataTableHeaderGroups';
import { fmtSenPlain } from '../../shared/format';
import { sheetText, type ReportSheet, type SheetRow, type SheetRowKind, type SheetTable } from './report-sheet';

/** A printed column: which sheet columns it carries (an amount and the % beside it), whether a rule follows it, and the
    heading over it. */
export type PrintedColumn = { label: string; cols: number[]; edge: boolean; headerGroup?: string };

/** The columns as printed: a % that rides beside an amount merges into its cell. */
export const printedColumns = (t: SheetTable): PrintedColumn[] => {
  const out: PrintedColumn[] = [];
  t.columns.forEach((c, i) => {
    if (c.beside && out.length > 0) {
      const last = out[out.length - 1];
      last.cols.push(i);
      if (c.edge) last.edge = true;
      return;
    }
    out.push({ label: c.label, cols: [i], edge: Boolean(c.edge), ...(c.headerGroup ? { headerGroup: c.headerGroup } : {}) });
  });
  return out;
};

/** Conts: the most columns under headings that fit side by side on the largest paper: four months of three brands. */
const MOST_UNDER_HEADINGS = 12;
/** Conts: a table as it is cut for paper. One with headings over its columns and too many of them for a page goes on in
    another, by whole headings, each with every name; any other is one piece. */
export const printedParts = (t: SheetTable): SheetTable[] => {
  const printed = printedColumns(t);
  if (printed.length <= MOST_UNDER_HEADINGS) return [t];
  const parts: number[][] = [];
  let taken = 0;
  for (const { from, to } of headerRuns(printed, 0, 0)) {
    const own = printed.slice(from, to + 1).flatMap((p) => p.cols);
    if (parts.length === 0 || taken + to - from + 1 > MOST_UNDER_HEADINGS) { parts.push([]); taken = 0; }
    parts.at(-1)!.push(...own);
    taken += to - from + 1;
  }
  return parts.length < 2 ? [t] : parts.map((cols) => ({
    ...t, columns: cols.map((i) => t.columns[i]!), rows: t.rows.map((r) => (r.cells.length === 0 ? r : { ...r, cells: cols.map((i) => r.cells[i] ?? null) })),
  }));
};

/** The table exactly as printed — pure, so a test reads it without a PDF.
    `body` is each cell's text (an amount alone where a % rides beside it);
    `beside` is that %, drawn small and grey to the amount's right, or null. */
export function printedTable(t: SheetTable, fmt: (sen: number) => string = fmtSenPlain): { head: string[]; body: string[][]; beside: Array<Array<string | null>>; printed: PrintedColumn[] } {
  const printed = printedColumns(t);
  const head = [t.title ?? '', ...printed.map((p) => p.label)];
  const cellText = (r: SheetRow, ci: number): string => sheetText(t.columns[ci]!, r.cells[ci] ?? null, fmt);
  const body = t.rows.map((r) => [r.label, ...printed.map((p) => (r.cells.length === 0 ? '' : cellText(r, p.cols[0]!)))]);
  const beside = t.rows.map((r) => [null, ...printed.map((p) => (r.cells.length === 0 || p.cols.length < 2 ? null : cellText(r, p.cols[1]!)))]);
  return { head, body, beside, printed };
}

export type PrintedStyle = { bold: boolean; italic: boolean; soft: boolean; fill: [number, number, number] | null; rule: number };

/** A row's dress on paper — the screen's own: bold, a fill, a rule above. */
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

/** The page a sheet prints on: portrait A4 for a narrow statement, landscape
    A4 once a table prints more than four figure columns, landscape A3 past
    eight — the paper grows, the type stays readable. Conts: past seven where a
    % rides beside the amounts (a fiscal year to its seventh month prints
    eight): the two do not fit an eighth of A4; and long names turn even a
    narrow statement sideways, for the room they get there. */
export type PrintedPage = { format: 'a4' | 'a3'; orientation: 'portrait' | 'landscape'; fontSize: number; labelW: number };
export const pageFor = (sheet: ReportSheet): PrintedPage => {
  const own = sheet.tables.filter((t) => !t.side).flatMap(printedParts);
  const widest = Math.max(0, ...own.map((t) => printedColumns(t).length));
  const most = own.some((t) => t.columns.some((c) => c.beside)) ? 7 : 8;
  const long = own.some((t) => t.longNames);
  if (widest <= 4 && !long) return { format: 'a4', orientation: 'portrait', fontSize: 8.5, labelW: Math.max(55, Math.min(110, 182 - widest * 30)) };
  if (widest <= most) return { format: 'a4', orientation: 'landscape', fontSize: 7, labelW: long ? Math.max(80, 269 - widest * 30) : 80 };
  return { format: 'a3', orientation: 'landscape', fontSize: 6.5, labelW: long ? Math.max(70, 392 - widest * 20) : 70 };
};
export const isLandscape = (sheet: ReportSheet): boolean => pageFor(sheet).orientation === 'landscape';

/** Conts: how a side table prints on the page its report chose: its figures at the right edge, 38 mm each at most, the
    name in the rest; smaller type past four figure columns, so that they fit upright. */
export const sideFit = (t: SheetTable, page: PrintedPage, avail: number): { fontSize: number; labelW: number; figureW: number } => {
  const n = Math.max(1, printedColumns(t).length);
  const figureW = Math.min(38, (avail - 42) / n);
  return { fontSize: n > 4 ? Math.min(7, page.fontSize) : page.fontSize, labelW: avail - n * figureW, figureW };
};

/** Conts: the name column's width, and each figure column's sideways (every one gets an equal share; upright the content
    decides). `need` is what each figure column's widest amount, the % beside it and the padding take, in mm: where the
    page's own share is less, an amount would break onto a second line, so the names give way, to 45 mm at the least. */
export const columnRoom = (page: PrintedPage, avail: number, need: number[]): { labelW: number; figureW?: number } => {
  const n = need.length;
  const sideways = page.orientation === 'landscape' && n > 0;
  const figures = sideways ? n * Math.max(...need) : need.reduce((sum, w) => sum + w, 0);
  const labelW = Math.max(45, Math.min(page.labelW, avail - figures));
  return sideways ? { labelW, figureW: (avail - labelW) / n } : { labelW };
};

type Lines = { top: number; right: number; bottom: number; left: number };
const lines = (over: Partial<Lines>): Lines => ({ top: 0, right: 0, bottom: 0, left: 0, ...over });

/* Points per millimetre — jsPDF's own k for unit 'mm'. */
const K = 72 / 25.4;
/* autoTable sets a top-aligned line's baseline this far below the padding, in font-size units. */
const BASELINE = 2 - 1.15;

export async function generateReportPdf(sheet: ReportSheet, opts: { fileName: string; action?: PdfAction }): Promise<void> {
  const page = pageFor(sheet);
  const doc = new jsPDF({ unit: 'mm', format: page.format, orientation: page.orientation });
  await ensurePdfCjkFont(doc, { title: sheet.title, subtitle: sheet.subtitle, meta: sheet.meta, tables: sheet.tables, notes: sheet.notes ?? [] });
  const fmt = sheet.fmt ?? fmtSenPlain;
  const pageW = doc.internal.pageSize.getWidth();
  const margin = 14;
  const avail = pageW - margin * 2;
  /* A % beside its amount: a size and a half smaller, in the room `slots` keeps free at the cell's right: a size's
     worth, or what the column's widest % takes (Conts: a loss many times the income runs to five figures). */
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

  /* The parts a wide table is cut into, side by side in the reader's hand: the same widths in each. */
  const pieces = sheet.tables.flatMap((whole) => {
    const fit = whole.side ? sideFit(whole, page, avail) : null;
    const fontSize = fit ? fit.fontSize : page.fontSize;
    const parts = printedParts(whole).map((t) => {
      const p = printedTable(t, fmt);
      const slots = p.printed.map((c, i) => (c.cols.length > 1 ? Math.max(page.fontSize * 1.05, widest(p.beside.map((r) => r[i + 1]), pctFont) + 0.8) : 0));
      return { t, p, slots, need: slots.map((slot, i) => widest(p.body.map((r) => r[i + 1]), fontSize) + slot + 3) };
    });
    const needs = parts.map((x) => x.need);
    const room = fit ?? columnRoom(page, avail, needs.length === 1 ? needs[0]! : Array<number>(Math.max(...needs.map((n) => n.length))).fill(Math.max(...needs.flat())));
    return parts.map((x, i) => ({ ...x, ...room, fontSize, goesOn: i > 0 }));
  });
  for (const { t, p, slots, labelW, figureW, fontSize, goesOn } of pieces) {
    if (goesOn) { doc.addPage(); y = margin; }
    const over = headerRuns(p.printed, 0, 0);
    autoTable(doc, {
      startY: y,
      head: over.length === 0 ? [p.head] : [
        [{ content: p.head[0]!, rowSpan: 2 }, ...over.map((g) => ({ content: g.label ?? '', colSpan: g.to - g.from + 1 }))],
        p.head.slice(1),
      ],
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
          if (data.column.index === 0) Object.assign(data.cell.styles, { halign: 'left', valign: 'bottom' });
          else if (over.length > 0) Object.assign(data.cell.styles, data.row.index === 0 ? { halign: 'center', lineWidth: lines({ top: 0.4, bottom: 0.1 }) } : { lineWidth: lines({ bottom: 0.4 }) });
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
        /* Conts: a column with a rule after it keeps the hairlines of the others. */
        const hair = DOC_TABLE_STYLES.lineWidth;
        if (s.rule > 0) data.cell.styles.lineWidth = lines({ top: s.rule, ...edge });
        else if (pc?.edge) data.cell.styles.lineWidth = { top: hair, bottom: hair, left: hair, ...edge };
        if (data.column.index === 0) {
          data.cell.styles.cellPadding = { top: row.kind === 'block' ? 3.5 : 1.2, bottom: 1.2, left: 1.5 + 3 * row.depth, right: 1.5 };
        } else if (pc && pc.cols.length > 1) {
          /* The amount keeps to the left of the slot the % is drawn in. */
          data.cell.styles.cellPadding = { top: 1.2, bottom: 1.2, left: 1.5, right: 1.5 + slots[data.column.index - 1]! };
        }
      },
      didDrawCell: (data) => {
        if (data.section !== 'body' || data.column.index === 0) return;
        const text = p.beside.at(data.row.index)?.[data.column.index];
        const row = t.rows.at(data.row.index);
        if (!text || !row) return;
        const s = printedStyle(row.kind);
        /* On the amount's own baseline, small and grey, flush with the cell's right edge. */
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
