import type { PerformanceGroupKey } from './performance-pnl';

export type Granularity = 'month' | 'quarter';

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = idx - ny * 12 + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

export const monthsBetween = (a: string, b: string): number => {
  const [ay, am] = a.split('-').map(Number) as [number, number];
  const [by, bm] = b.split('-').map(Number) as [number, number];
  return Math.max(0, (by * 12 + bm) - (ay * 12 + am) + 1);
};

export function monthEnd(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
}

export function quarterStart(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const q0 = Math.floor((m - 1) / 3) * 3 + 1;
  return `${y}-${String(q0).padStart(2, '0')}`;
}

export type DashboardPeriod = {
  key: string;
  label: string;
  from: string;
  to: string;
  months: string[];
  partial: boolean;
};

const monthPeriod = (month: string, today: string): DashboardPeriod => {
  const to = monthEnd(month);
  return { key: month, label: `${month.slice(5, 7)}/${month.slice(0, 4)}`, from: `${month}-01`, to, months: [month], partial: today <= to };
};
const quarterPeriod = (first: string, today: string): DashboardPeriod => {
  const months = [first, addMonths(first, 1), addMonths(first, 2)];
  const to = monthEnd(months[2]!);
  const q = Math.floor((Number(first.slice(5, 7)) - 1) / 3) + 1;
  return { key: `${first.slice(0, 4)}-Q${q}`, label: `Q${q} ${first.slice(0, 4)}`, from: `${first}-01`, to, months, partial: today <= to };
};

export type PeriodWindow = {
  granularity: Granularity;
  periods: number;
  from?: string | null;
  to?: string | null;
  today: string;
  forecastMonths?: string[];
  earliest?: string | null;
};

export function periodsFor(w: PeriodWindow): DashboardPeriod[] {
  const thisMonth = w.today.slice(0, 7);
  let start: string;
  let end: string;
  if (w.from && w.to) {
    start = w.from;
    end = w.to;
  } else {
    const lastForecast = [...(w.forecastMonths ?? [])].filter((m) => MONTH_RE.test(m)).sort().pop() ?? null;
    end = lastForecast && lastForecast > thisMonth ? lastForecast : thisMonth;
    const n = Math.max(1, w.periods);
    start = w.granularity === 'quarter' ? addMonths(quarterStart(thisMonth), -3 * (n - 1)) : addMonths(thisMonth, -(n - 1));
    if (w.earliest && MONTH_RE.test(w.earliest) && w.earliest > start) start = w.earliest;
  }
  if (w.granularity === 'quarter') {
    start = quarterStart(start);
    end = quarterStart(end);
  }
  if (end < start) end = start;
  const out: DashboardPeriod[] = [];
  if (w.granularity === 'quarter') {
    for (let m = start; m <= end; m = addMonths(m, 3)) out.push(quarterPeriod(m, w.today));
  } else {
    for (let m = start; m <= end; m = addMonths(m, 1)) out.push(monthPeriod(m, w.today));
  }
  return out;
}

export type Figures = {
  salesSen: number; costOfSalesSen: number; grossProfitSen: number; otherIncomeSen: number;
  expensesSen: number; staffCostSen: number; otherExpensesSen: number;
  profitBeforeTaxSen: number; taxationSen: number; netProfitSen: number;
};

export const emptyFigures = (): Figures => ({
  salesSen: 0, costOfSalesSen: 0, grossProfitSen: 0, otherIncomeSen: 0, expensesSen: 0, staffCostSen: 0, otherExpensesSen: 0,
  profitBeforeTaxSen: 0, taxationSen: 0, netProfitSen: 0,
});

export function addFigures(list: Figures[]): Figures {
  const out = emptyFigures();
  for (const f of list) for (const k of Object.keys(out) as Array<keyof Figures>) out[k] += f[k];
  return out;
}

export const STAFF_COST_CATEGORY_ID = 'pl:general:salary';

export const pct1 = (part: number, whole: number): number | null => (whole !== 0 ? Math.round((part / whole) * 1000) / 10 : null);
export const ratio2 = (part: number, whole: number): number | null => (whole !== 0 ? Math.round((part / whole) * 100) / 100 : null);

export const COST_GROUPS = [
  { key: 'sofa', label: 'Sofa' },
  { key: 'bedding', label: 'Bedding' },
  { key: 'accessories', label: 'Accessories' },
  { key: 'dining', label: 'Dining' },
  { key: 'others', label: 'Others' },
] as const;
export type CostGroupKey = (typeof COST_GROUPS)[number]['key'];

export function costGroupOfItemGroup(itemGroup: string | null | undefined): CostGroupKey | null {
  const g = String(itemGroup ?? '').trim().toUpperCase();
  if (!g) return 'others';
  if (g.includes('SERVICE') || g.startsWith('SVC')) return null;
  if (g.includes('SOFA')) return 'sofa';
  if (g.includes('MATTRESS') || g.includes('BEDFRAME')) return 'bedding';
  if (g.includes('DINING')) return 'dining';
  if (g.includes('BEDLINE') || g.includes('ACCESSOR') || g.includes('DIFFUSER') || g.includes('CARPET')) return 'accessories';
  return 'others';
}

export function costGroupOfPerformance(key: PerformanceGroupKey | 'renovation'): CostGroupKey | null {
  switch (key) {
    case 'sofa': return 'sofa';
    case 'mattress': case 'bedframe': return 'bedding';
    case 'accessory': return 'accessories';
    case 'dining': return 'dining';
    case 'service': return null;
    default: return 'others';
  }
}

export type CostStructureGroup = { key: CostGroupKey; label: string; spendSen: number; purchaseSen: number; closingStockSen: number };

export const emptyCostStructure = (): Record<CostGroupKey, CostStructureGroup> =>
  Object.fromEntries(COST_GROUPS.map((g) => [g.key, { key: g.key, label: g.label, spendSen: 0, purchaseSen: 0, closingStockSen: 0 }])) as Record<CostGroupKey, CostStructureGroup>;

export const costStructureList = (by: Record<CostGroupKey, CostStructureGroup>): CostStructureGroup[] =>
  COST_GROUPS.map((g) => by[g.key]).filter((g) => g.key !== 'others' || g.spendSen !== 0 || g.purchaseSen !== 0 || g.closingStockSen !== 0);

export type BalanceSummary = {
  assetsSen: number; liabilitiesSen: number; equitySen: number; earningsSen: number;
  currentAssetsSen: number; currentLiabilitiesSen: number; inventorySen: number;
  debtToAssetPct: number | null;
  checkSen: number;
};

export type Ratios = {
  grossMarginPct: number | null; netMarginPct: number | null;
  currentRatio: number | null; quickRatio: number | null;
  roePct: number | null; roaPct: number | null;
};

export function ratiosOf(actual: Figures | null, bs: BalanceSummary | null): Ratios {
  return {
    grossMarginPct: actual ? pct1(actual.grossProfitSen, actual.salesSen) : null,
    netMarginPct: actual ? pct1(actual.netProfitSen, actual.salesSen) : null,
    currentRatio: bs ? ratio2(bs.currentAssetsSen, bs.currentLiabilitiesSen) : null,
    quickRatio: bs ? ratio2(bs.currentAssetsSen - bs.inventorySen, bs.currentLiabilitiesSen) : null,
    roePct: actual && bs ? pct1(actual.netProfitSen, bs.equitySen + bs.earningsSen) : null,
    roaPct: actual && bs ? pct1(actual.netProfitSen, bs.assetsSen) : null,
  };
}

export const COMPARE_GROUPS = [
  { key: 'sofa', label: 'Sofa' },
  { key: 'bedding', label: 'Bedding' },
  { key: 'dining', label: 'Dining' },
  { key: 'accessories', label: 'Accessories' },
  { key: 'service', label: 'Service' },
  { key: 'others', label: 'Others' },
] as const;
export type CompareGroupKey = (typeof COMPARE_GROUPS)[number]['key'];

export function compareGroupOfItemGroup(itemGroup: string | null | undefined): CompareGroupKey {
  const g = String(itemGroup ?? '').trim().toUpperCase();
  if (g.includes('SERVICE') || g.startsWith('SVC')) return 'service';
  return costGroupOfItemGroup(g) ?? 'others';
}

export function compareGroupOfPerformance(key: PerformanceGroupKey | 'renovation'): CompareGroupKey {
  switch (key) {
    case 'sofa': return 'sofa';
    case 'mattress': case 'bedframe': return 'bedding';
    case 'accessory': return 'accessories';
    case 'dining': return 'dining';
    case 'service': return 'service';
    default: return 'others';
  }
}

export type GroupAccountBinding = { group_code: string; sales_account: string | null; sales_return_account: string | null; purchase_account: string | null };
export type CompareAccounts = { sales: Map<CompareGroupKey, Set<string>>; purchase: Map<CompareGroupKey, Set<string>> };
export function compareAccountsOf(bindings: GroupAccountBinding[]): CompareAccounts {
  const sales = new Map<CompareGroupKey, Set<string>>();
  const purchase = new Map<CompareGroupKey, Set<string>>();
  const takenSales = new Set<string>();
  const takenPurchase = new Set<string>();
  const put = (map: Map<CompareGroupKey, Set<string>>, taken: Set<string>, key: CompareGroupKey, raw: string | null | undefined) => {
    const code = String(raw ?? '').trim();
    if (!code || taken.has(code)) return;
    taken.add(code);
    const set = map.get(key) ?? new Set<string>();
    set.add(code);
    map.set(key, set);
  };
  for (const b of bindings) {
    const key = compareGroupOfItemGroup(b.group_code);
    put(sales, takenSales, key, b.sales_account);
    put(sales, takenSales, key, b.sales_return_account);
    put(purchase, takenPurchase, key, b.purchase_account);
  }
  return { sales, purchase };
}

export const compareGroupOfSalesAccount = (code: string, accounts: CompareAccounts): CompareGroupKey => {
  for (const [key, set] of accounts.sales) if (set.has(code)) return key;
  return 'others';
};
export const compareGroupOfPurchaseAccount = (code: string, accounts: CompareAccounts): CompareGroupKey => {
  for (const [key, set] of accounts.purchase) if (set.has(code)) return key;
  return 'others';
};

export type CompareAcc = { actualSalesSen: number; performanceSalesSen: number; performanceCostSen: number; forecastSalesSen: number; forecastCostSen: number };
export const emptyCompare = (): Record<CompareGroupKey, CompareAcc> =>
  Object.fromEntries(COMPARE_GROUPS.map((g) => [g.key, { actualSalesSen: 0, performanceSalesSen: 0, performanceCostSen: 0, forecastSalesSen: 0, forecastCostSen: 0 }])) as Record<CompareGroupKey, CompareAcc>;

export type CompareHas = { actual: boolean; forecast: boolean };

export type CompareTotals = {
  actualSalesSen: number | null;
  performanceSalesSen: number | null; performanceCostSen: number | null; performanceGpSen: number | null; performanceGpPct: number | null;
  forecastSalesSen: number | null; forecastCostSen: number | null; forecastGpSen: number | null; forecastGpPct: number | null;
};
export type CompareGroup = CompareTotals & { key: CompareGroupKey; label: string };

const sidesOf = (a: CompareAcc, has: CompareHas): CompareTotals => ({
  actualSalesSen: has.actual ? a.actualSalesSen : null,
  performanceSalesSen: has.actual ? a.performanceSalesSen : null,
  performanceCostSen: has.actual ? a.performanceCostSen : null,
  performanceGpSen: has.actual ? a.performanceSalesSen - a.performanceCostSen : null,
  performanceGpPct: has.actual ? pct1(a.performanceSalesSen - a.performanceCostSen, a.performanceSalesSen) : null,
  forecastSalesSen: has.forecast ? a.forecastSalesSen : null,
  forecastCostSen: has.forecast ? a.forecastCostSen : null,
  forecastGpSen: has.forecast ? a.forecastSalesSen - a.forecastCostSen : null,
  forecastGpPct: has.forecast ? pct1(a.forecastSalesSen - a.forecastCostSen, a.forecastSalesSen) : null,
});

export function compareList(by: Record<CompareGroupKey, CompareAcc>, has: CompareHas): CompareGroup[] {
  return COMPARE_GROUPS
    .filter((g) => g.key !== 'others' || Object.values(by.others).some((v) => v !== 0))
    .map((g) => ({ key: g.key, label: g.label, ...sidesOf(by[g.key], has) }));
}

export function compareTotals(by: Record<CompareGroupKey, CompareAcc>, has: CompareHas): CompareTotals {
  const sum = (f: keyof CompareAcc): number => Object.values(by).reduce((s, a) => s + a[f], 0);
  return sidesOf({ actualSalesSen: sum('actualSalesSen'), performanceSalesSen: sum('performanceSalesSen'), performanceCostSen: sum('performanceCostSen'), forecastSalesSen: sum('forecastSalesSen'), forecastCostSen: sum('forecastCostSen') }, has);
}
