export type ForecastCell = { bp: number } | { amtSen: number };
export type ForecastLines = Record<string, ForecastCell>;
export type ForecastGrid = Record<string, ForecastLines>;
export type ForecastAccount = { code: string; name: string; section: string; type: string };

export const FORECAST_MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const FORECAST_BLOCKS = [
  { key: 'tradingIncome', title: 'Trading income', sections: ['SALES', 'SALES ADJUSTMENTS'] },
  { key: 'costOfSales', title: 'Cost of sales', sections: ['COST OF GOODS SOLD'] },
  { key: 'otherIncome', title: 'Other income', sections: ['OTHER INCOMES', 'EXTRA-ORDINARY INCOME'] },
  { key: 'expenses', title: 'Expenses', sections: ['EXPENSES'] },
  { key: 'taxation', title: 'Taxation', sections: ['TAXATION'] },
] as const;
export type ForecastBlockKey = (typeof FORECAST_BLOCKS)[number]['key'];

export const blockOfSection = (section: string): ForecastBlockKey | null =>
  FORECAST_BLOCKS.find((b) => (b.sections as readonly string[]).includes(section))?.key ?? null;
export const isSalesAccount = (a: ForecastAccount): boolean => blockOfSection(a.section) === 'tradingIncome';

export const isAmountCell = (c: ForecastCell): c is { amtSen: number } => 'amtSen' in c;
export const cellLabel = (month: string, code: string, field: 'amount' | 'percent'): string => `${month} ${code} ${field}`;

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
const cellOf = (lines: ForecastLines, code: string): ForecastCell | undefined => (Object.prototype.hasOwnProperty.call(lines, code) ? lines[code] : undefined);

export type ValidatedGrid = { ok: true; grid: ForecastGrid } | { ok: false; cell: string; reason: string };

export function validateGrid(raw: unknown, accounts: ForecastAccount[]): ValidatedGrid {
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  const months = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!months) return { ok: false, cell: 'months', reason: 'months must be an object keyed YYYY-MM' };
  const grid: ForecastGrid = {};
  for (const month of Object.keys(months).sort()) {
    if (!FORECAST_MONTH_RE.test(month)) return { ok: false, cell: month, reason: 'not a month (YYYY-MM)' };
    const lines = months[month];
    if (lines === null || typeof lines !== 'object' || Array.isArray(lines)) return { ok: false, cell: month, reason: 'a month holds an object of lines' };
    const clean: ForecastLines = {};
    for (const [code, cell] of Object.entries(lines as Record<string, unknown>)) {
      const acc = byCode.get(code);
      if (!acc) return { ok: false, cell: `${month} ${code}`, reason: 'not an account on the P&L' };
      if (cell === null || typeof cell !== 'object' || Array.isArray(cell)) return { ok: false, cell: `${month} ${code}`, reason: 'a cell is { bp } or { amtSen }' };
      const c = cell as Record<string, unknown>;
      const hasBp = c.bp !== undefined && c.bp !== null;
      const hasAmt = c.amtSen !== undefined && c.amtSen !== null;
      if (hasBp && hasAmt) return { ok: false, cell: `${month} ${code}`, reason: 'a cell is an amount OR a percent, never both' };
      if (!hasBp && !hasAmt) return { ok: false, cell: `${month} ${code}`, reason: 'an empty cell is left out, not sent' };
      if (hasAmt) {
        if (!isInt(c.amtSen)) return { ok: false, cell: cellLabel(month, code, 'amount'), reason: 'amount must be a whole number of sen' };
        clean[code] = { amtSen: c.amtSen };
      } else {
        if (isSalesAccount(acc)) return { ok: false, cell: cellLabel(month, code, 'percent'), reason: 'a sales line takes an amount — it is what the percentages are of' };
        if (!isInt(c.bp) || c.bp < 0) return { ok: false, cell: cellLabel(month, code, 'percent'), reason: 'percent must be a whole number of basis points, zero or more' };
        clean[code] = { bp: c.bp };
      }
    }
    grid[month] = clean;
  }
  return { ok: true, grid };
}

export function forecastSalesSen(lines: ForecastLines, accounts: ForecastAccount[]): number {
  let sum = 0;
  for (const a of accounts) {
    if (!isSalesAccount(a)) continue;
    const c = cellOf(lines, a.code);
    if (c && isAmountCell(c)) sum += c.amtSen;
  }
  return sum;
}

const round = (v: number): number => Math.sign(v) * Math.round(Math.abs(v));

export type ForecastLine = {
  code: string; name: string; section: string; block: ForecastBlockKey;
  amountSen: number;
  bp: number | null;
  keyed: 'amount' | 'percent';
};
export type ForecastTotals = {
  tradingIncomeSen: number; costOfSalesSen: number; grossProfitSen: number; otherIncomeSen: number;
  expensesSen: number; profitBeforeTaxSen: number; taxationSen: number; netProfitSen: number;
};
export type ForecastFigures = { salesSen: number; lines: ForecastLine[]; totals: ForecastTotals };

export function monthFigures(lines: ForecastLines, accounts: ForecastAccount[]): ForecastFigures {
  const salesSen = forecastSalesSen(lines, accounts);
  const out: ForecastLine[] = [];
  for (const a of accounts) {
    const block = blockOfSection(a.section);
    const c = cellOf(lines, a.code);
    if (!block || !c) continue;
    if (isAmountCell(c)) {
      out.push({ code: a.code, name: a.name, section: a.section, block, amountSen: c.amtSen, bp: salesSen !== 0 ? round((c.amtSen / salesSen) * 10000) : null, keyed: 'amount' });
    } else {
      out.push({ code: a.code, name: a.name, section: a.section, block, amountSen: round((salesSen * c.bp) / 10000), bp: c.bp, keyed: 'percent' });
    }
  }
  const sum = (key: ForecastBlockKey): number => out.filter((l) => l.block === key).reduce((s, l) => s + l.amountSen, 0);
  const tradingIncomeSen = sum('tradingIncome');
  const costOfSalesSen = sum('costOfSales');
  const otherIncomeSen = sum('otherIncome');
  const expensesSen = sum('expenses');
  const taxationSen = sum('taxation');
  const grossProfitSen = tradingIncomeSen - costOfSalesSen;
  const profitBeforeTaxSen = grossProfitSen + otherIncomeSen - expensesSen;
  return {
    salesSen, lines: out,
    totals: { tradingIncomeSen, costOfSalesSen, grossProfitSen, otherIncomeSen, expensesSen, profitBeforeTaxSen, taxationSen, netProfitSen: profitBeforeTaxSen - taxationSen },
  };
}

export function inheritMonth(prev: ForecastLines | undefined): ForecastLines {
  const next: ForecastLines = {};
  for (const [code, c] of Object.entries(prev ?? {})) if (!isAmountCell(c)) next[code] = { bp: c.bp };
  return next;
}

export const sortedMonths = (grid: ForecastGrid): string[] => Object.keys(grid).sort();

export function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}
