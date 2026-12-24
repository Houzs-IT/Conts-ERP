import { useQuery } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { retryUnlessClientError } from '../../../lib/retryPolicy';
import type { LaidNode } from './report-layout';

export type Granularity = 'month' | 'quarter';

export type DashboardFigures = {
  salesSen: number; costOfSalesSen: number; grossProfitSen: number; otherIncomeSen: number;
  expensesSen: number; staffCostSen: number; otherExpensesSen: number;
  profitBeforeTaxSen: number; taxationSen: number; netProfitSen: number;
};
export type DashboardPerformance = {
  groups: Array<{ key: string; label: string; salesSen: number; cogsSen: number; gpSen: number; gpPct: number | null }>;
  salesSen: number; cogsSen: number; gpSen: number; totalGpPct: number | null;
};
export type CostStructureGroup = { key: string; label: string; spendSen: number; purchaseSen: number; closingStockSen: number };
export type CompareTotals = {
  actualSalesSen: number | null;
  performanceSalesSen: number | null; performanceCostSen: number | null; performanceGpSen: number | null; performanceGpPct: number | null;
  forecastSalesSen: number | null; forecastCostSen: number | null; forecastGpSen: number | null; forecastGpPct: number | null;
};
export type CompareGroup = CompareTotals & { key: string; label: string };
export type DashboardCompare = { groups: CompareGroup[]; totals: CompareTotals };
export type DashboardCashFlow = { inSen: number; outSen: number; netSen: number; openingSen: number; closingSen: number; tree: LaidNode[] };
export type BalanceSummary = {
  assetsSen: number; liabilitiesSen: number; equitySen: number; earningsSen: number;
  currentAssetsSen: number; currentLiabilitiesSen: number; inventorySen: number;
  debtToAssetPct: number | null; checkSen: number;
};
export type Ratios = {
  grossMarginPct: number | null; netMarginPct: number | null;
  currentRatio: number | null; quickRatio: number | null;
  roePct: number | null; roaPct: number | null;
};
export type DashboardPeriod = {
  key: string; label: string; from: string; to: string; months: string[];
  partial: boolean;
  actual: DashboardFigures | null;
  forecast: DashboardFigures | null;
  performance: DashboardPerformance | null;
  compare: DashboardCompare | null;
  costStructure: { groups: CostStructureGroup[] } | null;
  cashFlow: DashboardCashFlow | null;
  balanceSheet: BalanceSummary | null;
  ratios: Ratios;
  stock: { closingProvisional: boolean };
};
export type DashboardPayload = {
  granularity: Granularity;
  today: string;
  window: { from: string; to: string };
  forecastMonths: string[];
  groups: { performance: Array<{ key: string; label: string }>; compare: Array<{ key: string; label: string }>; costStructure: Array<{ key: string; label: string }> };
  periods: DashboardPeriod[];
  cached?: boolean;
};

export type DashboardParams = { granularity: Granularity; periods?: number | null; from?: string | null; to?: string | null };

export const dashboardPath = (p: DashboardParams): string => {
  const q = new URLSearchParams();
  q.set('granularity', p.granularity);
  if (p.periods) q.set('periods', String(p.periods));
  if (p.from && p.to) { q.set('from', p.from); q.set('to', p.to); }
  return `/accounting/dashboard?${q.toString()}`;
};

export const useFinanceDashboard = (p: DashboardParams) => useQuery({
  queryKey: ['finance-dashboard', p.granularity, p.periods ?? null, p.from ?? null, p.to ?? null],
  queryFn: () => authedFetch<DashboardPayload>(dashboardPath(p)),
  staleTime: 30_000,
  retry: retryUnlessClientError,
});
