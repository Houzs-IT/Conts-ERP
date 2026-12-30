// @vitest-environment node
// (No DOM here — the pure matrix, plus a write-excel-file round-trip read back
// with SheetJS. The node env gives a Blob with .arrayBuffer(), which jsdom's lacks.)
/* The Excel a Finance report exports reads like the screen (owner 2026-09-19:
   excel 那边也要优化): title and period on top, the same columns, a block title
   bold, a category bold, a row indented by its depth, a total shaded, a net
   line shaded darker with a rule above; amounts are NUMBERS with the
   bracketed-negative format, a % a number with the % format, a dash a dash. */
import { describe, expect, it } from 'vitest';
import { read, utils } from 'xlsx';
import type { ReportSheet, SheetColumn } from './report-sheet';
import { AMOUNT_FORMAT, PCT_FORMAT, columnWidths, rowCells, sheetMatrix, sheetName, stickyRows } from './report-sheet-xlsx';

const sheet: ReportSheet = {
  title: 'P&L',
  subtitle: '2026/09/01 – 2026/09/19 · % of sales · on the saved layout',
  meta: [{ label: 'Period', value: '2026/09/01 – 2026/09/19' }],
  tables: [{
    columns: [{ label: 'Amount', kind: 'amount' }, { label: '% of sales', kind: 'pct' }],
    rows: [
      { kind: 'block', depth: 0, label: 'Expenses', cells: [] },
      { kind: 'category', depth: 1, label: 'General expense', cells: [173_358_06, 28.7] },
      { kind: 'row', depth: 2, label: '900-S100 · STAFF SALARIES & OVERTIME', cells: [1_067_642, 1.8] },
      { kind: 'row', depth: 2, label: '900-A014 · ADVERT - SHOWROOM', cells: [-1_500, null] },
      { kind: 'unassigned', depth: 1, label: 'Unassigned', cells: [100, 0] },
      { kind: 'total', depth: 0, label: 'Total expenses', cells: [173_358_06, 28.7] },
      { kind: 'net', depth: 0, label: 'NET PROFIT', cells: [-41_500, -6.9] },
    ],
  }],
  notes: ['Expenses as booked.'],
};

describe('sheetMatrix', () => {
  it('lays the title, the subtitle, a blank, the header, then every row in the screen\'s dress', () => {
    const m = sheetMatrix(sheet);
    expect(m[0]).toEqual([{ value: 'P&L', type: String, fontWeight: 'bold', fontSize: 14, columnSpan: 3 }]);
    expect(m[1]![0]).toMatchObject({ value: sheet.subtitle, columnSpan: 3 });
    expect(m[2]).toEqual([]);
    expect(m[3]!.map((c) => c?.value)).toEqual(['', 'Amount', '% of sales']);
    expect(m[3]![1]).toMatchObject({ fontWeight: 'bold', align: 'right', bottomBorderStyle: 'thin' });
    /* A block title spans the row, bold; nothing to add up. */
    expect(m[4]).toEqual([{ value: 'Expenses', type: String, indent: 0, fontWeight: 'bold', fontSize: 11, columnSpan: 3 }]);
    /* A category is bold and indented one; an account row two. */
    expect(m[5]![0]).toMatchObject({ value: 'General expense', indent: 1, fontWeight: 'bold' });
    expect(m[5]![1]).toMatchObject({ value: 173_358.06, type: Number, format: AMOUNT_FORMAT, align: 'right', fontWeight: 'bold' });
    expect(m[5]![2]).toMatchObject({ value: 0.287, type: Number, format: PCT_FORMAT });
    expect(m[6]![0]).toMatchObject({ value: '900-S100 · STAFF SALARIES & OVERTIME', indent: 2 });
    expect(m[6]![0]).not.toHaveProperty('fontWeight');
    /* A negative stays a number — the format brackets it; nothing prints a dash. */
    expect(m[7]![1]).toMatchObject({ value: -15, type: Number, format: AMOUNT_FORMAT });
    expect(m[7]![2]).toMatchObject({ value: '-', type: String, align: 'right' });
    expect(m[8]![0]).toMatchObject({ value: 'Unassigned', fontStyle: 'italic' });
    /* A total is shaded with a rule above; a net line darker with a heavier rule. */
    expect(m[9]![0]).toMatchObject({ value: 'Total expenses', fontWeight: 'bold', backgroundColor: '#eceeea', topBorderStyle: 'thin' });
    expect(m[9]![1]).toMatchObject({ backgroundColor: '#eceeea' });
    expect(m[10]![0]).toMatchObject({ value: 'NET PROFIT', fontWeight: 'bold', backgroundColor: '#e3e6e0', topBorderStyle: 'medium' });
    expect(m[10]![1]).toMatchObject({ value: -415 });
    /* The notes at the foot. */
    expect(m[11]).toEqual([]);
    expect(m[12]![0]).toMatchObject({ value: 'Expenses as booked.', columnSpan: 3 });
  });

  it('sizes the columns — the name wide, an amount, a % narrow — and names the sheet within Excel\'s rules', () => {
    expect(columnWidths(sheet)).toEqual([{ width: 46 }, { width: 14 }, { width: 9 }]);
    expect(sheetName('Cash Flow (every bank and cash account)')).toBe('Cash Flow (every bank and cash');
    expect(sheetName('P&L / BS: 2026?')).toBe('P&L BS 2026');
    expect(rowCells({ kind: 'row', depth: 1, label: 'x', cells: [null] }, [{ label: 'T', kind: 'text' }])[1]).toMatchObject({ value: '-' });
  });

  /* Conts: an account's name longer than the column was cut off by the amount beside it. */
  it('widens the name column for a long name, up to a limit; a heading over the figures and the notes do not count', () => {
    const named = (label: string, cells: number[] = [100, 5]): ReportSheet => ({ ...sheet, tables: [{ ...sheet.tables[0]!, rows: [{ kind: 'row', depth: 2, label, cells }] }] });
    expect(columnWidths(named('X'.repeat(50)))[0]).toEqual({ width: 62 });
    expect(columnWidths(named('X'.repeat(90)))[0]).toEqual({ width: 80 });
    expect(columnWidths(named('X'.repeat(90), []))[0]).toEqual({ width: 46 });
    const long = named('X'.repeat(90));
    expect(columnWidths({ ...long, tables: [{ ...long.tables[0]!, longNames: true }] })[0]).toEqual({ width: 108 });
  });

  /* Conts: "Total renovation" lost its first letter to the % before it. */
  it("widens an amount's column for its own name, up to a limit", () => {
    const named = (label: string): ReportSheet => ({ ...sheet, tables: [{ ...sheet.tables[0]!, columns: [{ label, kind: 'amount' }, { label: '%', kind: 'pct', beside: true }] }] });
    expect(['Nov 2026', 'Total renovation', 'X'.repeat(40)].map((label) => columnWidths(named(label)).slice(1).map((c) => c.width))).toEqual([[14, 9], [17, 9], [24, 9]]);
  });

  /* Conts: the P&L's statement with a small table under it (By department; Compared with the ledger). */
  it('titles a side table over its names, keeps every amount in a wide column, and stands a dash to the right', () => {
    const two: ReportSheet = {
      ...sheet,
      tables: [
        { columns: [{ label: 'Nov 2026', kind: 'amount' }, { label: '%', kind: 'pct', beside: true }, { label: 'Oct 2026', kind: 'amount' }, { label: '%', kind: 'pct', beside: true }], rows: [{ kind: 'row', depth: 1, label: 'Rental (Cost)', cells: ['–', '', 500, ''] }] },
        { side: true, title: 'By department', columns: [{ label: 'Income', kind: 'amount' }, { label: 'Net profit', kind: 'amount' }], rows: [{ kind: 'net', depth: 0, label: 'Overall', cells: [100, -100] }] },
      ],
    };
    expect(columnWidths(two)).toEqual([{ width: 46 }, { width: 14 }, { width: 14 }, { width: 14 }, { width: 9 }]);
    const m = sheetMatrix(two);
    expect(m[4]!.slice(1).map((c) => [c?.value, c?.align])).toEqual([['–', 'right'], ['', 'right'], [5, 'right'], ['', 'right']]);
    expect(m[6]!.map((c) => c?.value)).toEqual(['By department', 'Income', 'Net profit']);
    expect(rowCells({ kind: 'row', depth: 0, label: 'x', cells: ['Paid'] }, [{ label: 'T', kind: 'text' }])[1]).not.toHaveProperty('align');
  });

  /* Conts: a P&L with each month by brand. */
  it('writes a heading once, merged over the columns under it, in a row above their names that stays put with them', async () => {
    const columns = ['Nov 2026', 'Oct 2026'].flatMap((headerGroup): SheetColumn[] => [{ label: 'Total', kind: 'amount', headerGroup }, { label: '%', kind: 'pct', beside: true, headerGroup }]);
    const months: ReportSheet = { ...sheet, tables: [{ columns, rows: [{ kind: 'row', depth: 1, label: 'RENT', cells: [100, 1, 200, 2] }] }] };
    const m = sheetMatrix(months);
    expect(m[3]!.map((c) => (c ? [c.value, c.columnSpan, c.align] : null))).toEqual([['', undefined, undefined], ['Nov 2026', 2, 'center'], null, ['Oct 2026', 2, 'center'], null]);
    expect(m[4]!.map((c) => c?.value)).toEqual(['', 'Total', '%', 'Total', '%']);
    expect([stickyRows(months), stickyRows(sheet)]).toEqual([5, 4]);
    const writeXlsxFile = (await import('write-excel-file/browser')).default;
    const blob = await writeXlsxFile(m, { sheet: 'P&L', columns: columnWidths(months), stickyRowsCount: stickyRows(months), stickyColumnsCount: 1 }).toBlob();
    const ws = read(new Uint8Array(await blob.arrayBuffer()), { type: 'array' }).Sheets['P&L']!;
    expect(ws['!merges']!.map((r) => utils.encode_range(r)).filter((r) => r.includes('4'))).toEqual(['B4:C4', 'D4:E4']);
    expect([ws.B4!.v, ws.D4!.v, ws.D6!.v]).toEqual(['Nov 2026', 'Oct 2026', 2]);
  });

  it('writes a workbook Excel reads back — the values in their cells, the amounts as numbers', async () => {
    const writeXlsxFile = (await import('write-excel-file/browser')).default;
    const blob = await writeXlsxFile(sheetMatrix(sheet), { sheet: sheetName(sheet.title), columns: columnWidths(sheet), stickyRowsCount: 4, stickyColumnsCount: 1 }).toBlob();
    const wb = read(new Uint8Array(await blob.arrayBuffer()), { type: 'array', cellNF: true });
    expect(wb.SheetNames).toEqual(['P&L']);
    const ws = wb.Sheets['P&L']!;
    const grid = utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true });
    expect(grid[0]![0]).toBe('P&L');
    /* An empty header cell reads back as nothing at all. */
    expect(grid[3]!.slice(1)).toEqual(['Amount', '% of sales']);
    expect(grid[5]).toEqual(['General expense', 173_358.06, 0.287]);
    expect(grid[7]).toEqual(['900-A014 · ADVERT - SHOWROOM', -15, '-']);
    expect(grid[10]).toEqual(['NET PROFIT', -415, -0.069]);
    expect(ws.B6!.z).toBe(AMOUNT_FORMAT);
    expect(ws.C6!.z).toBe(PCT_FORMAT);
  });
});
