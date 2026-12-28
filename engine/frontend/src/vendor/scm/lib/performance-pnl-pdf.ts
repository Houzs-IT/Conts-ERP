import { fmtDate } from '../../shared/format';
import type { PdfAction } from './pdf-common';
import { fmtPerf, type PerformanceReport } from './performance-report-queries';
import { performanceTables, type PerformanceSheetOptions, type ReportSheet } from './report-sheet';
import { generateReportPdf } from './report-sheet-pdf';
import { downloadReportXlsx } from './report-sheet-xlsx';

export function performanceSheet(r: PerformanceReport, opts: PerformanceSheetOptions = {}): ReportSheet {
  const period = `${fmtDate(r.from)} – ${fmtDate(r.to)}`;
  const { tables, notes } = performanceTables(r, opts);
  return {
    title: 'Performance P&L',
    subtitle: `Sales orders dated ${period} · ${r.orders.counted} orders, ${r.orders.notDelivered} not yet delivered · % of sales`,
    meta: [
      { label: 'Period', value: period },
      { label: 'Orders', value: `${r.orders.counted} (${r.orders.notDelivered} not yet delivered)` },
    ],
    tables,
    notes,
    fmt: fmtPerf,
  };
}

const fileBase = (r: PerformanceReport): string => `performance-pnl-${r.from}-to-${r.to}`;

export const generatePerformancePdf = (r: PerformanceReport, opts: PerformanceSheetOptions & { action?: PdfAction } = {}): Promise<void> =>
  generateReportPdf(performanceSheet(r, opts), { fileName: `${fileBase(r)}.pdf`, action: opts.action });

export const downloadPerformanceXlsx = (r: PerformanceReport, opts: PerformanceSheetOptions = {}): Promise<void> =>
  downloadReportXlsx(performanceSheet(r, opts), `${fileBase(r)}.xlsx`);
