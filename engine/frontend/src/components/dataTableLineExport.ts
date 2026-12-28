import { isoForExport } from "../lib/csv";
import { headerRuns, type HeaderRun } from "./dataTableHeaderGroups";

export type ExportCell = string | number | null;
export type ExportFormat = "text" | "number" | "money" | "rate" | "date";

export type LineExportColumn<T, L> = {
  key: string;
  label: string;
  exportLabel?: string;
  getValue?: (row: T) => string | number | boolean | null | undefined;
  exportValue?: (row: T) => ExportCell;
  lineValue?(row: T, line: L): ExportCell;
  exportFormat?: ExportFormat;
  headerGroup?: string;
};

export type DataTableLineExport<T, L> = {
  fetchRows: (need: { exportKeys: string[]; filterKeys: string[] }) => Promise<T[]>;
  linesOf: (row: T) => readonly L[];
  sheetName: string;
  onError: (e: Error) => void;
};

export type LineExportMatrix = {
  groups: HeaderRun[];
  header: string[];
  formats: ExportFormat[];
  body: ExportCell[][];
};

const cellOf = (v: string | number | boolean | null | undefined): ExportCell => {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  const s = isoForExport(v);
  return typeof s === "number" ? s : s === "" ? null : s;
};

export function exportableColumns<T, L>(columns: readonly LineExportColumn<T, L>[]): LineExportColumn<T, L>[] {
  return columns.filter((c) => c.getValue || c.exportValue || c.lineValue);
}

export function buildLineExportMatrix<T, L>(
  rows: readonly T[],
  linesOf: (row: T) => readonly L[],
  columns: readonly LineExportColumn<T, L>[],
): LineExportMatrix {
  const cols = exportableColumns(columns);
  const docCell = (c: LineExportColumn<T, L>, row: T): ExportCell =>
    c.exportValue ? c.exportValue(row) : cellOf(c.getValue?.(row));
  const body: ExportCell[][] = [];
  for (const row of rows) {
    const lines = linesOf(row);
    const doc = cols.map((c) => (c.lineValue ? null : docCell(c, row)));
    if (lines.length === 0) {
      body.push(doc);
      continue;
    }
    for (const line of lines) {
      body.push(cols.map((c, i) => (c.lineValue ? cellOf(c.lineValue(row, line)) : doc[i]!)));
    }
  }
  return {
    groups: headerRuns(cols, 0, 0),
    header: cols.map((c) => c.exportLabel || c.label || c.key),
    formats: cols.map((c) => c.exportFormat ?? "text"),
    body,
  };
}

const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30);
export function excelDaySerial(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(t) ? null : (t - EXCEL_EPOCH_MS) / 86_400_000;
}

const NUMBER_FORMAT: Record<ExportFormat, string | null> = {
  text: null,
  number: "General",
  money: "#,##0.00",
  rate: "#,##0.00##",
  date: "dd/mm/yyyy",
};

export async function writeLineExportFile(matrix: LineExportMatrix, sheetName: string, fileName: string): Promise<void> {
  const XLSX = await import("../lib/xlsx-runtime");
  const blocks = matrix.groups.filter((g) => g.label !== null);
  const top = blocks.length > 0 ? [matrix.header.map((_, c) => blocks.find((b) => b.from === c)?.label ?? null)] : [];
  const firstRow = top.length + 1;
  const ws = XLSX.utils.aoa_to_sheet([...top, matrix.header, ...matrix.body]) as Record<string, unknown>;
  const merges = blocks.filter((b) => b.to > b.from).map((b) => ({ s: { r: 0, c: b.from }, e: { r: 0, c: b.to } }));
  if (merges.length > 0) ws["!merges"] = merges;
  matrix.formats.forEach((fmt, c) => {
    const z = NUMBER_FORMAT[fmt];
    if (!z) return;
    for (let r = firstRow; r < firstRow + matrix.body.length; r += 1) {
      const addr = XLSX.utils.encode_cell({ r, c });
      const cell = ws[addr] as { t?: string; v?: unknown; z?: string } | undefined;
      if (!cell) continue;
      if (fmt === "date" && typeof cell.v === "string") {
        const serial = excelDaySerial(cell.v);
        if (serial === null) continue;
        ws[addr] = { t: "n", v: serial, z };
      } else if (cell.t === "n") {
        cell.z = z;
      }
    }
  });
  ws["!cols"] = matrix.header.map((h) => ({ wch: Math.min(42, Math.max(10, h.length + 2)) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFileXLSX(wb, fileName);
}
