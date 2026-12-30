/* The PDF a Finance report exports prints the sheet the screen shows (owner
   2026-09-19: pdf 不好看，就应该和原本的一样) — pure here: the printed columns
   (a % beside its amount merges into one cell — the amount as the cell's
   text, the % drawn beside it, never under it: owner 2026-09-20 百分比应该在
   数字旁边而不是下面), the head and body as text, each row kind's dress, the
   page a sheet prints on. */
import { describe, expect, it } from 'vitest';
import type { ReportSheet, SheetColumn, SheetTable } from './report-sheet';
import { columnRoom, isLandscape, pageFor, printedColumns, printedParts, printedStyle, printedTable, sideFit } from './report-sheet-pdf';

const monthly: SheetTable = {
  columns: [
    { label: '累计 08/2026 – 09/2026', kind: 'amount' }, { label: '%', kind: 'pct', beside: true, edge: true },
    { label: '09/2026', kind: 'amount' }, { label: '%', kind: 'pct', beside: true },
  ],
  rows: [
    { kind: 'block', depth: 0, label: 'Expenses', cells: [] },
    { kind: 'row', depth: 1, label: 'RENT', cells: [200_000, 20, null, null] },
    { kind: 'net', depth: 0, label: 'NET PROFIT', cells: [-41_500, -6.9, 100, 0.1] },
  ],
};

describe('the printed table', () => {
  it('merges a % beside its amount into one printed column — the amount as the text, the % beside it — keeps the 累计 edge, and blanks a block', () => {
    expect(printedColumns(monthly)).toEqual([
      { label: '累计 08/2026 – 09/2026', cols: [0, 1], edge: true },
      { label: '09/2026', cols: [2, 3], edge: false },
    ]);
    const p = printedTable(monthly);
    expect(p.head).toEqual(['', '累计 08/2026 – 09/2026', '09/2026']);
    expect(p.body).toEqual([
      ['Expenses', '', ''],
      ['RENT', '2,000.00', '-'],
      ['NET PROFIT', '(415.00)', '1.00'],
    ]);
    expect(p.beside).toEqual([
      [null, null, null],
      [null, '20.0%', '-'],
      [null, '-6.9%', '0.1%'],
    ]);
  });

  it('prints a statement\'s two columns as they are, nothing beside, in the report\'s own money dress', () => {
    const t: SheetTable = { columns: [{ label: 'Amount', kind: 'amount' }, { label: '% of sales', kind: 'pct' }], rows: [{ kind: 'total', depth: 0, label: 'Total', cells: [5, 50] }] };
    const p = printedTable(t, (sen) => `RM ${sen}`);
    expect(p.body).toEqual([['Total', 'RM 5', '50.0%']]);
    expect(p.beside).toEqual([[null, null, null]]);
    expect(p.head).toEqual(['', 'Amount', '% of sales']);
  });

  it('dresses each row kind as the screen does — bold, the two shades, a rule above a total and a heavier one above a net line', () => {
    expect(printedStyle('block')).toMatchObject({ bold: true, fill: null, rule: 0 });
    expect(printedStyle('category')).toMatchObject({ bold: true, fill: null });
    expect(printedStyle('row')).toMatchObject({ bold: false, italic: false, fill: null, rule: 0 });
    expect(printedStyle('unassigned')).toMatchObject({ italic: true, soft: true });
    expect(printedStyle('total')).toEqual({ bold: true, italic: false, soft: false, fill: [236, 238, 234], rule: 0.2 });
    expect(printedStyle('net')).toEqual({ bold: true, italic: false, soft: false, fill: [227, 230, 224], rule: 0.4 });
  });

  it('picks the paper by the columns printed: portrait A4 up to four, landscape A4 to eight, landscape A3 beyond — the type stays readable', () => {
    const base: ReportSheet = { title: 'P&L', subtitle: '', meta: [], tables: [] };
    const cols = (n: number): SheetTable => ({ columns: Array.from({ length: n }, (_, i) => ({ label: `c${i}`, kind: 'amount' as const })), rows: [] });
    expect(pageFor({ ...base, tables: [cols(2)] })).toEqual({ format: 'a4', orientation: 'portrait', fontSize: 8.5, labelW: 110 });
    expect(pageFor({ ...base, tables: [cols(4)] })).toEqual({ format: 'a4', orientation: 'portrait', fontSize: 8.5, labelW: 62 });
    expect(pageFor({ ...base, tables: [cols(5)] })).toEqual({ format: 'a4', orientation: 'landscape', fontSize: 7, labelW: 80 });
    expect(pageFor({ ...base, tables: [cols(7)] })).toEqual({ format: 'a4', orientation: 'landscape', fontSize: 7, labelW: 80 });
    /* 累计 and twelve months: thirteen printed columns, each an amount with its % beside. */
    expect(pageFor({ ...base, tables: [cols(13)] })).toEqual({ format: 'a3', orientation: 'landscape', fontSize: 6.5, labelW: 70 });
    expect(isLandscape({ ...base, tables: [cols(4)] })).toBe(false);
    expect(isLandscape({ ...base, tables: [cols(5)] })).toBe(true);
    /* Two months with a % beside each still print as two columns — upright. */
    expect(isLandscape({ ...base, tables: [monthly] })).toBe(false);
  });

  /* Conts: the fiscal year to date prints any number of months from one to twelve, a % beside each amount. */
  it('takes the wider paper from eight columns with a % beside each', () => {
    const months = (n: number): ReportSheet => ({
      title: 'P&L', subtitle: '', meta: [], tables: [{ columns: Array.from({ length: n }, () => [monthly.columns[2]!, monthly.columns[3]!]).flat(), rows: [] }],
    });
    expect(pageFor(months(7)).format).toBe('a4');
    expect(pageFor(months(8)).format).toBe('a3');
  });

  /* Conts: a P&L with each month by brand, three columns under each month's name. */
  it('cuts a table with more columns under headings than the paper holds, between two headings, every name in each part', () => {
    const months = (n: number): SheetTable => ({
      columns: Array.from({ length: n }, (_, m) => ['A', 'B', 'Total'].flatMap((label): SheetColumn[] => [
        { label, kind: 'amount', headerGroup: `Month ${m}` }, { label: '%', kind: 'pct', beside: true, edge: label === 'Total', headerGroup: `Month ${m}` },
      ])).flat(),
      rows: [{ kind: 'block', depth: 0, label: 'Expenses', cells: [] }, { kind: 'row', depth: 1, label: 'RENT', cells: Array.from({ length: n * 6 }, (_, i) => i) }],
    });
    const said = (t: SheetTable) => printedColumns(t).map((c) => c.headerGroup);
    expect(printedColumns(months(1))[2]).toEqual({ label: 'Total', cols: [4, 5], edge: true, headerGroup: 'Month 0' });
    expect(printedParts(months(4))).toEqual([months(4)]);
    const parts = printedParts(months(6));
    expect(parts.map((t) => [...new Set(said(t))])).toEqual([['Month 0', 'Month 1', 'Month 2', 'Month 3'], ['Month 4', 'Month 5']]);
    expect(parts.map((t) => t.rows.map((r) => [r.label, r.cells.length, r.cells[0]]))).toEqual([[['Expenses', 0, undefined], ['RENT', 24, 0]], [['Expenses', 0, undefined], ['RENT', 12, 24]]]);
    const page = (t: SheetTable) => pageFor({ title: '', subtitle: '', meta: [], tables: [t] });
    expect([1, 2, 6].map((n) => { const { format, orientation } = page(months(n)); return `${format} ${orientation}`; })).toEqual(['a4 portrait', 'a4 landscape', 'a3 landscape']);
    /* Any other table is one piece, a year of months too. */
    const year: SheetTable = { columns: Array.from({ length: 13 }, () => [monthly.columns[2]!, monthly.columns[3]!]).flat(), rows: [] };
    expect(printedParts(year)).toEqual([year]);
  });

  /* Conts: the entries that are open on Receipts and payments print under their line, a sentence each. */
  it('turns a statement with long names sideways, and gives them what the figures leave', () => {
    const long = (n: number): ReportSheet => ({ title: '', subtitle: '', meta: [], tables: [{ longNames: true, columns: Array.from({ length: n }, () => ({ label: '', kind: 'amount' as const })), rows: [] }] });
    expect(pageFor(long(4))).toEqual({ format: 'a4', orientation: 'landscape', fontSize: 7, labelW: 149 });
    expect(columnRoom(pageFor(long(4)), 269, Array(4).fill(20))).toEqual({ labelW: 149, figureW: 30 });
    expect([7, 13].map((n) => pageFor(long(n)).labelW)).toEqual([80, 132]);
  });

  it('lets the names give way to the figures, so that no amount breaks onto a second line', () => {
    const upright = pageFor({ title: '', subtitle: '', meta: [], tables: [{ columns: Array(4).fill({ label: '', kind: 'amount' }), rows: [] }] });
    expect(columnRoom(upright, 182, [28, 28, 28, 28])).toEqual({ labelW: 62 });
    expect(columnRoom(upright, 182, [34, 31, 31, 34])).toEqual({ labelW: 52 });
    expect(columnRoom(upright, 182, [40, 40, 40, 40])).toEqual({ labelW: 45 });
    const sideways = pageFor({ title: '', subtitle: '', meta: [], tables: [{ columns: Array(7).fill({ label: '', kind: 'amount' }), rows: [] }] });
    expect(columnRoom(sideways, 269, Array(7).fill(20))).toEqual({ labelW: 80, figureW: 27 });
    expect(columnRoom(sideways, 269, [20, 20, 28, 20, 20, 20, 20])).toEqual({ labelW: 73, figureW: 28 });
  });

  /* Conts: a one-month P&L with By department under it (six figures a row) stays an upright statement. */
  it('leaves the paper to the report\'s own table, and fits a side table on it with its title over the names', () => {
    const cols = (n: number): SheetTable => ({ side: true, title: 'By department', columns: Array.from({ length: n }, (_, i) => ({ label: `c${i}`, kind: 'amount' as const })), rows: [] });
    const sheet: ReportSheet = { title: 'P&L', subtitle: '', meta: [], tables: [monthly, cols(6)] };
    expect(isLandscape(sheet)).toBe(false);
    expect(printedTable(cols(1)).head).toEqual(['By department', 'c0']);
    const portrait = pageFor(sheet);
    for (const n of [1, 6, 7]) {
      const fit = sideFit(cols(n), portrait, 182);
      expect(fit.labelW + n * fit.figureW).toBeCloseTo(182);
      expect(fit.figureW).toBeGreaterThanOrEqual(20);
      expect(fit.fontSize).toBe(n > 4 ? 7 : 8.5);
    }
    expect(sideFit(cols(1), portrait, 182)).toMatchObject({ figureW: 38, labelW: 144 });
  });
});
