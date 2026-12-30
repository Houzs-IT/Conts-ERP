// ----------------------------------------------------------------------------
// report-sheet-xlsx — a Finance report's sheet as an Excel workbook that reads
// like the screen (owner 2026-09-19: excel 那边也要优化 … 就应该和原本的一样): the
// title and the period on top, the same columns, a block title bold, a
// category bold, an account row indented by its depth, an unassigned row
// italic, a total row shaded, a subtotal (net) row shaded darker with a rule
// above — the screen's own shades. Amounts are NUMBERS in the cell with the
// bracketed-negative format, so a sum in Excel still adds; a % is a number
// with the % format; a dash stays a dash. The header row and the name
// column stay put while the sheet scrolls, as on the screen.
// `write-excel-file` is loaded lazily so it never touches the first bundle.
// ----------------------------------------------------------------------------

import type { CellObject } from 'write-excel-file/browser';
import { headerRuns } from '../../../components/dataTableHeaderGroups';
import type { ReportSheet, SheetColumn, SheetRow, SheetRowKind, SheetTable } from './report-sheet';
import { XLSX_FONT } from './xlsx-font';

type Cell = CellObject | null;
type Row = Cell[];
type SheetData = Row[];

/* The screen's own colours (tokens.css): ink, soft text, the two shades. */
const INK = '#11140f';
const SOFT = '#8a8578';
const TOTAL_FILL = '#eceeea';
const NET_FILL = '#e3e6e0';
const RULE = '#c9c7c0';

/** 1,234.56 — a negative in parentheses, as every Finance report reads it. */
export const AMOUNT_FORMAT = '#,##0.00;(#,##0.00)';
export const PCT_FORMAT = '0.0%';

const LABEL_WIDTH = 46;
const LABEL_WIDEST = 80;
const LONG_LABEL_WIDEST = 120;
const AMOUNT_WIDTH = 14;
const AMOUNT_WIDEST = 24;
const PCT_WIDTH = 9;

/** How a row of each kind dresses every one of its cells. */
export const kindStyle = (kind: SheetRowKind): Partial<Cell & object> => {
  switch (kind) {
    case 'block': return { fontWeight: 'bold', fontSize: 11 };
    case 'category': return { fontWeight: 'bold' };
    case 'unassigned': return { fontStyle: 'italic', textColor: SOFT };
    case 'total': return { fontWeight: 'bold', backgroundColor: TOTAL_FILL, topBorderStyle: 'thin', topBorderColor: RULE };
    case 'net': return { fontWeight: 'bold', backgroundColor: NET_FILL, topBorderStyle: 'medium', topBorderColor: INK };
    default: return {};
  }
};

const figure = (col: SheetColumn, v: number | string | null, style: object): Cell => {
  if (v === null) return { value: '-', type: String, align: 'right', textColor: SOFT, ...style };
  if (typeof v === 'string' || col.kind === 'text') return { value: String(v), type: String, ...(col.kind === 'text' ? {} : { align: 'right' as const }), ...style };
  if (col.kind === 'pct') return { value: v / 100, type: Number, format: PCT_FORMAT, align: 'right', textColor: SOFT, ...style };
  return { value: v / 100, type: Number, format: AMOUNT_FORMAT, align: 'right', ...style };
};

/** One table row as Excel cells: the label indented by its depth, then a cell per column. */
export const rowCells = (r: SheetRow, columns: SheetColumn[]): Row => {
  const style = kindStyle(r.kind);
  const label: Cell = { value: r.label, type: String, indent: r.depth, ...style };
  if (r.cells.length === 0) return [{ ...label, columnSpan: columns.length + 1 }];
  return [label, ...columns.map((c, i) => figure(c, r.cells[i] ?? null, style))];
};

const headerCell = (label: string, align: 'left' | 'right'): Cell =>
  ({ value: label, type: String, fontWeight: 'bold', align, bottomBorderStyle: 'thin', bottomBorderColor: INK });

/** A table's column names; Conts: above them, where some stand under a heading (a month over its brands), a row with one
    merged cell for each heading. Its first cell is there though it is empty: without it the Mac's own preview draws that
    row as tall as the page. */
const headRows = (t: SheetTable): Row[] => {
  const names = [headerCell(t.title ?? '', 'left'), ...t.columns.map((c) => headerCell(c.label, 'right'))];
  const runs = headerRuns(t.columns, 0, 0);
  if (runs.length === 0) return [names];
  return [[{ value: '', type: String }, ...runs.flatMap(({ label, from, to }): Row => (label === null ? Array<Cell>(to - from + 1).fill(null) : [
    { value: label, type: String, fontWeight: 'bold', align: 'center', columnSpan: to - from + 1, bottomBorderStyle: 'thin', bottomBorderColor: RULE, leftBorderStyle: 'thin', leftBorderColor: RULE },
    ...Array<Cell>(to - from).fill(null),
  ]))], names];
};

/** The whole sheet as write-excel-file's matrix — pure, so a test reads it without a workbook. */
export function sheetMatrix(sheet: ReportSheet): SheetData {
  const width = 1 + Math.max(1, ...sheet.tables.map((t) => t.columns.length));
  const rows: SheetData = [
    [{ value: sheet.title, type: String, fontWeight: 'bold', fontSize: 14, columnSpan: width }],
    [{ value: sheet.subtitle, type: String, textColor: SOFT, columnSpan: width }],
  ];
  sheet.tables.forEach((t) => {
    rows.push([]);
    rows.push(...headRows(t));
    for (const r of t.rows) rows.push(rowCells(r, t.columns));
  });
  if (sheet.notes && sheet.notes.length > 0) {
    rows.push([]);
    for (const n of sheet.notes) rows.push([{ value: n, type: String, textColor: SOFT, columnSpan: width }]);
  }
  return rows;
}

/** The column widths: the name column wide, an amount column, a % column narrower — a column as wide as any table on
    the sheet needs it (Conts: an amount in a % column's width prints as ####, and a name longer than its column is
    cut off by the amount beside it; capitals run a little wider than the digits a width is counted in; nor is an
    amount's own name cut off by the % before it). */
export const columnWidths = (sheet: ReportSheet): Array<{ width: number }> => {
  const count = Math.max(0, ...sheet.tables.map((t) => t.columns.length));
  const isPct = (i: number): boolean => sheet.tables.every((t) => !t.columns[i] || t.columns[i].kind === 'pct');
  const amountWidth = (i: number): number => Math.max(AMOUNT_WIDTH, Math.min(AMOUNT_WIDEST, 1 + Math.max(...sheet.tables.map((t) => t.columns[i]?.label.length ?? 0))));
  const names = sheet.tables.flatMap((t) => t.rows.filter((r) => r.cells.length > 0).map((r) => Math.ceil(r.label.length * 1.15) + 2 * r.depth));
  const widest = sheet.tables.some((t) => t.longNames) ? LONG_LABEL_WIDEST : LABEL_WIDEST;
  return [{ width: Math.min(widest, Math.max(LABEL_WIDTH, ...names)) }, ...Array.from({ length: count }, (_, i) => ({ width: isPct(i) ? PCT_WIDTH : amountWidth(i) }))];
};

/** The rows that stay put while the sheet scrolls: the title, the subtitle, a blank and the first table's header. */
export const stickyRows = (sheet: ReportSheet): number => 3 + (sheet.tables[0] ? headRows(sheet.tables[0]).length : 1);

/** Excel forbids / \ ? * [ ] : in a sheet's name and more than 31 characters. */
export const sheetName = (title: string): string => title.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31).trim() || 'Report';

/** Write the sheet and hand it to the browser as a download. */
export async function downloadReportXlsx(sheet: ReportSheet, fileName: string): Promise<void> {
  const writeXlsxFile = (await import('write-excel-file/browser')).default;
  await writeXlsxFile(sheetMatrix(sheet), {
    sheet: sheetName(sheet.title),
    columns: columnWidths(sheet),
    /* The name column stays put too. */
    stickyRowsCount: stickyRows(sheet),
    stickyColumnsCount: 1,
  }, XLSX_FONT).toFile(fileName);
}
