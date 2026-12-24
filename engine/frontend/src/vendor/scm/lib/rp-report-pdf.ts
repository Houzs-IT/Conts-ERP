import { fmtDate, fmtSenPlain } from '../../shared/format';
import type { PdfAction } from './pdf-common';
import type { RpReport } from './rp-report-queries';
import { cashFlowTable, type CashFlowSheetOptions, type ReportSheet } from './report-sheet';
import { generateReportPdf } from './report-sheet-pdf';
import { downloadReportXlsx } from './report-sheet-xlsx';

export const fmtRp = (sen: number): string => fmtSenPlain(sen);

export function cashFlowSheet(r: RpReport, opts: CashFlowSheetOptions = {}): ReportSheet {
  const period = `${fmtDate(r.from)} – ${fmtDate(r.to)}`;
  const rows = r.byParty ? 'By debtor / creditor' : "By the owner's accounts";
  return {
    title: 'Cash Flow',
    subtitle: `${period} · every bank and cash account · ${rows.toLowerCase()} · % of the side's total`,
    meta: [
      { label: 'Period', value: period },
      { label: 'Accounts', value: r.columns.map((c) => c.code).join(', ') },
      { label: 'Rows', value: rows },
    ],
    tables: [cashFlowTable(r, opts)],
    fmt: fmtRp,
  };
}

const fileBase = (r: RpReport): string => `cash-flow-${r.from}-to-${r.to}`;

export const generateRpPdf = (r: RpReport, opts: CashFlowSheetOptions & { action?: PdfAction } = {}): Promise<void> =>
  generateReportPdf(cashFlowSheet(r, opts), { fileName: `${fileBase(r)}.pdf`, action: opts.action });

export const downloadRpXlsx = (r: RpReport, opts: CashFlowSheetOptions = {}): Promise<void> =>
  downloadReportXlsx(cashFlowSheet(r, opts), `${fileBase(r)}.xlsx`);
