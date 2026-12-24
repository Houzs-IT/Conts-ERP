import type { Cell, Row, SheetData } from 'write-excel-file';
import type { ReportSheet, SheetColumn, SheetRow, SheetRowKind } from './report-sheet';

const INK = '#11140f';
const SOFT = '#8a8578';
const TOTAL_FILL = '#eceeea';
const NET_FILL = '#e3e6e0';
const RULE = '#c9c7c0';

export const AMOUNT_FORMAT = '#,##0.00;(#,##0.00)';
export const PCT_FORMAT = '0.0%';

const LABEL_WIDTH = 46;
const LABEL_WIDEST = 80;
const AMOUNT_WIDTH = 14;
const PCT_WIDTH = 9;

export const kindStyle = (kind: SheetRowKind): Partial<Cell & object> => {
  switch (kind) {
    case 'block': return { fontWeight: 'bold', fontSize: 11 };
    case 'category': return { fontWeight: 'bold' };
    case 'unassigned': return { fontStyle: 'italic', color: SOFT };
    case 'total': return { fontWeight: 'bold', backgroundColor: TOTAL_FILL, topBorderStyle: 'thin', topBorderColor: RULE };
    case 'net': return { fontWeight: 'bold', backgroundColor: NET_FILL, topBorderStyle: 'medium', topBorderColor: INK };
    default: return {};
  }
};

const figure = (col: SheetColumn, v: number | string | null, style: object): Cell => {
  if (v === null) return { value: '-', type: String, align: 'right', color: SOFT, ...style };
  if (typeof v === 'string' || col.kind === 'text') return { value: String(v), type: String, ...(col.kind === 'text' ? {} : { align: 'right' as const }), ...style };
  if (col.kind === 'pct') return { value: v / 100, type: Number, format: PCT_FORMAT, align: 'right', color: SOFT, ...style };
  return { value: v / 100, type: Number, format: AMOUNT_FORMAT, align: 'right', ...style };
};

export const rowCells = (r: SheetRow, columns: SheetColumn[]): Row => {
  const style = kindStyle(r.kind);
  const label: Cell = { value: r.label, type: String, indent: r.depth, ...style };
  if (r.cells.length === 0) return [{ ...label, span: columns.length + 1 }];
  return [label, ...columns.map((c, i) => figure(c, r.cells[i] ?? null, style))];
};

const headerCell = (label: string, align: 'left' | 'right'): Cell =>
  ({ value: label, type: String, fontWeight: 'bold', align, bottomBorderStyle: 'thin', bottomBorderColor: INK });

export function sheetMatrix(sheet: ReportSheet): SheetData {
  const width = 1 + Math.max(1, ...sheet.tables.map((t) => t.columns.length));
  const rows: SheetData = [
    [{ value: sheet.title, type: String, fontWeight: 'bold', fontSize: 14, span: width }],
    [{ value: sheet.subtitle, type: String, color: SOFT, span: width }],
  ];
  sheet.tables.forEach((t) => {
    rows.push([]);
    rows.push([headerCell(t.title ?? '', 'left'), ...t.columns.map((c) => headerCell(c.label, 'right'))]);
    for (const r of t.rows) rows.push(rowCells(r, t.columns));
  });
  if (sheet.notes && sheet.notes.length > 0) {
    rows.push([]);
    for (const n of sheet.notes) rows.push([{ value: n, type: String, color: SOFT, span: width }]);
  }
  return rows;
}

export const columnWidths = (sheet: ReportSheet): Array<{ width: number }> => {
  const count = Math.max(0, ...sheet.tables.map((t) => t.columns.length));
  const isPct = (i: number): boolean => sheet.tables.every((t) => !t.columns[i] || t.columns[i].kind === 'pct');
  const names = sheet.tables.flatMap((t) => t.rows.filter((r) => r.cells.length > 0).map((r) => Math.ceil(r.label.length * 1.15) + 2 * r.depth));
  return [{ width: Math.min(LABEL_WIDEST, Math.max(LABEL_WIDTH, ...names)) }, ...Array.from({ length: count }, (_, i) => ({ width: isPct(i) ? PCT_WIDTH : AMOUNT_WIDTH }))];
};

export const sheetName = (title: string): string => title.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31).trim() || 'Report';

export async function downloadReportXlsx(sheet: ReportSheet, fileName: string): Promise<void> {
  const writeXlsxFile = (await import('write-excel-file')).default;
  await writeXlsxFile(sheetMatrix(sheet), {
    fileName,
    sheet: sheetName(sheet.title),
    columns: columnWidths(sheet),
    stickyRowsCount: 4,
    stickyColumnsCount: 1,
  });
}
