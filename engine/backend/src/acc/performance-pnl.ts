import { isDeliveryFeeServiceCode, isServiceLine } from '../scm/shared/service-sku';
import { SO_DELIVERED_OR_BEYOND, SO_NOT_AN_ORDER } from '../scm/shared/so-deliverable-states';
import { layOutBlock, type LaidLine, type LaidNode, type Layout, type LayoutItem } from './report-layout';

type Db = any;

export type PerformanceSettings = { rateBp: number; account: string };
export const DEFAULT_PERFORMANCE_SETTINGS: PerformanceSettings = { rateBp: 1600, account: '900-O001' };

export async function loadPerformanceSettings(sb: Db, companyId: number): Promise<{ ok: true; settings: PerformanceSettings } | { ok: false; reason: string }> {
  const { data, error } = await sb.from('acc_company_settings')
    .select('performance_opex_rate_bp, performance_opex_account')
    .eq('company_id', companyId)
    .maybeSingle();
  if (error) return { ok: false, reason: error.message };
  return { ok: true, settings: performanceSettingsOf((data ?? null) as PerformanceSettingsRow | null) };
}

export type PerformanceSettingsRow = { performance_opex_rate_bp?: number | null; performance_opex_account?: string | null };
export function performanceSettingsOf(row: PerformanceSettingsRow | null): PerformanceSettings {
  const rate = Number(row?.performance_opex_rate_bp);
  return {
    rateBp: row?.performance_opex_rate_bp != null && Number.isFinite(rate) ? rate : DEFAULT_PERFORMANCE_SETTINGS.rateBp,
    account: String(row?.performance_opex_account ?? '').trim() || DEFAULT_PERFORMANCE_SETTINGS.account,
  };
}

export async function savePerformanceSettings(sb: Db, companyId: number, s: PerformanceSettings, actor: string | null): Promise<{ ok: true } | { ok: false; reason: string }> {
  const { error } = await sb.from('acc_company_settings').upsert({
    company_id: companyId,
    performance_opex_rate_bp: s.rateBp,
    performance_opex_account: s.account,
    updated_at: new Date().toISOString(),
    updated_by: actor,
  }, { onConflict: 'company_id' });
  if (error) return { ok: false, reason: error.message };
  return { ok: true };
}

export const PERFORMANCE_GROUPS = [
  { key: 'bedframe', label: 'Bedframe' },
  { key: 'mattress', label: 'Mattress' },
  { key: 'sofa', label: 'Sofa' },
  { key: 'dining', label: 'Dining' },
  { key: 'accessory', label: 'Accessory' },
  { key: 'service', label: 'Service / transport income' },
  { key: 'others', label: 'Others' },
] as const;
export type PerformanceGroupKey = (typeof PERFORMANCE_GROUPS)[number]['key'];

export function performanceGroupOf(line: { item_group: string | null; item_code: string | null }): PerformanceGroupKey {
  if (isServiceLine({ itemGroup: line.item_group, itemCode: line.item_code })) return 'service';
  const g = String(line.item_group ?? '').toLowerCase();
  if (g.includes('mattress')) return 'mattress';
  if (g.includes('sofa')) return 'sofa';
  if (g.includes('bedframe')) return 'bedframe';
  if (g.includes('dining')) return 'dining';
  if (g.includes('accessor')) return 'accessory';
  return 'others';
}

export type PerfOrder = { doc_no: string; so_date: string; status: string; delivery_fee_sen: number | null; so_kind?: string | null };
export const RENOVATION_GROUP_LABEL = 'Renovation (by completion — not in the books)';
export type PerfRenovationInput = { earnedSen: number; invoicedSen: number; contracts: number; costByAccount: Record<string, number> };
export type PerfRenovation = {
  earnedSen: number; costSen: number; gpSen: number; gpPct: number | null;
  invoicedSen: number; differenceSen: number; contracts: number;
};
export type PerfLine = {
  doc_no: string; item_group: string | null; item_code: string | null; qty: number | null;
  total_sen: number | null; unit_cost_sen: number | null; line_cost_sen: number | null; cancelled: boolean | null;
};
export type PerfExpense = { code: string; name: string; amountSen: number };

export type PerformanceGroup = { key: PerformanceGroupKey | 'renovation'; label: string; lines: number; salesSen: number; cogsSen: number; gpSen: number; gpPct: number | null };
export type PerformanceReport = {
  from: string; to: string;
  orders: { counted: number; notDelivered: number; excludedDraft: number; excludedCancelled: number };
  groups: PerformanceGroup[];
  totals: { salesSen: number; cogsSen: number; gpSen: number; gpPct: number | null; salesExServiceSen: number };
  operatingExpense: {
    rateBp: number; baseSen: number; amountSen: number;
    account: string; accountName: string | null; accountFound: boolean;
    bookedSen: number;
  };
  otherIncome: PerfExpense[];
  otherIncomeSen: number;
  otherExpenses: PerfExpense[];
  otherExpensesSen: number;
  netSen: number; netPct: number | null;
  settings: PerformanceSettings;
  renovation: PerfRenovation | null;
};

const pct = (part: number, whole: number): number | null => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);

export function buildPerformanceReport(p: {
  from: string; to: string;
  orders: PerfOrder[]; lines: PerfLine[]; expenses: PerfExpense[];
  otherIncome?: PerfExpense[];
  settings: PerformanceSettings;
  account: { code: string; name: string } | null;
  renovation?: PerfRenovationInput | null;
}): PerformanceReport {
  const excludedDraft = p.orders.filter((o) => String(o.status) === 'DRAFT').length;
  const excludedCancelled = p.orders.filter((o) => String(o.status) === 'CANCELLED').length;
  const live = p.orders.filter((o) => !SO_NOT_AN_ORDER.has(String(o.status)) && o.so_kind !== 'RENOVATION');
  const liveDocs = new Set(live.map((o) => o.doc_no));

  const at = new Map<PerformanceGroupKey, { lines: number; salesSen: number; cogsSen: number }>(
    PERFORMANCE_GROUPS.map((g) => [g.key, { lines: 0, salesSen: 0, cogsSen: 0 }]),
  );
  const hasFeeLine = new Set<string>();
  for (const l of p.lines) {
    if (!liveDocs.has(l.doc_no) || l.cancelled === true) continue;
    const a = at.get(performanceGroupOf(l))!;
    /* The order's own cost: unit cost × quantity, written on the line when
       it was priced; recomputed from the parts only when the line predates
       the column. */
    const cost = l.line_cost_sen != null ? Number(l.line_cost_sen) : Math.round(Number(l.qty ?? 0) * Number(l.unit_cost_sen ?? 0));
    a.lines += 1;
    a.salesSen += Number(l.total_sen ?? 0);
    a.cogsSen += cost;
    if (isDeliveryFeeServiceCode(l.item_code)) hasFeeLine.add(l.doc_no);
  }
  for (const o of live) {
    if (!hasFeeLine.has(o.doc_no) && Number(o.delivery_fee_sen ?? 0) > 0) at.get('service')!.salesSen += Number(o.delivery_fee_sen);
  }

  const groups: PerformanceGroup[] = PERFORMANCE_GROUPS
    .map((g) => {
      const a = at.get(g.key)!;
      return { key: g.key, label: g.label, lines: a.lines, salesSen: a.salesSen, cogsSen: a.cogsSen, gpSen: a.salesSen - a.cogsSen, gpPct: pct(a.salesSen - a.cogsSen, a.salesSen) };
    })
    .filter((g) => g.key !== 'others' || g.lines > 0 || g.salesSen !== 0 || g.cogsSen !== 0);

  const ren = p.renovation && (p.renovation.contracts > 0 || Object.values(p.renovation.costByAccount).some((v) => v !== 0)) ? p.renovation : null;
  const renCostSen = ren ? Object.values(ren.costByAccount).reduce((s, v) => s + v, 0) : 0;
  const renovation: PerfRenovation | null = ren ? {
    earnedSen: ren.earnedSen, costSen: renCostSen, gpSen: ren.earnedSen - renCostSen, gpPct: pct(ren.earnedSen - renCostSen, ren.earnedSen),
    invoicedSen: ren.invoicedSen, differenceSen: ren.invoicedSen - ren.earnedSen, contracts: ren.contracts,
  } : null;
  if (renovation) {
    groups.push({
      key: 'renovation', label: RENOVATION_GROUP_LABEL, lines: renovation.contracts,
      salesSen: renovation.earnedSen, cogsSen: renovation.costSen, gpSen: renovation.gpSen, gpPct: renovation.gpPct,
    });
  }
  const salesSen = groups.reduce((s, g) => s + g.salesSen, 0);
  const cogsSen = groups.reduce((s, g) => s + g.cogsSen, 0);
  const gpSen = salesSen - cogsSen;
  const serviceSalesSen = at.get('service')!.salesSen;
  const salesExServiceSen = salesSen - serviceSalesSen - (renovation?.earnedSen ?? 0);

  const opexSen = Math.round((salesExServiceSen * p.settings.rateBp) / 10000);
  const code = p.settings.account;
  const replaced = p.expenses.find((e) => e.code === code) ?? null;
  const accountFound = p.account != null;
  /* Only the named account is replaced — and only when the chart carries
     it; a code the chart does not know replaces nothing, and the report
     says so rather than quietly dropping a booked expense. */
  const asBooked = ren ? p.expenses.map((e) => ({ ...e, amountSen: e.amountSen - (ren.costByAccount[e.code] ?? 0) })) : p.expenses;
  const otherExpenses = (accountFound ? asBooked.filter((e) => e.code !== code) : asBooked)
    .filter((e) => e.amountSen !== 0)
    .sort((a, b) => a.code.localeCompare(b.code));
  const otherExpensesSen = otherExpenses.reduce((s, e) => s + e.amountSen, 0);
  const otherIncome = (p.otherIncome ?? []).filter((e) => e.amountSen !== 0).sort((a, b) => a.code.localeCompare(b.code));
  const otherIncomeSen = otherIncome.reduce((s, e) => s + e.amountSen, 0);
  const netSen = gpSen + otherIncomeSen - opexSen - otherExpensesSen;

  return {
    from: p.from, to: p.to,
    orders: {
      counted: live.length,
      notDelivered: live.filter((o) => !SO_DELIVERED_OR_BEYOND.has(String(o.status))).length,
      excludedDraft, excludedCancelled,
    },
    groups,
    totals: { salesSen, cogsSen, gpSen, gpPct: pct(gpSen, salesSen), salesExServiceSen },
    operatingExpense: {
      rateBp: p.settings.rateBp, baseSen: salesExServiceSen, amountSen: opexSen,
      account: code, accountName: p.account?.name ?? null, accountFound,
      bookedSen: accountFound ? (replaced?.amountSen ?? 0) : 0,
    },
    otherIncome, otherIncomeSen,
    otherExpenses, otherExpensesSen,
    netSen, netPct: pct(netSen, salesSen),
    settings: p.settings,
    renovation,
  };
}

export type PerformanceLayout = {
  stored: boolean;
  baseSen: number | null;
  otherIncome: LaidNode[];
  expenses: LaidNode[];
};

const fmtRm2 = (sen: number): string =>
  new Intl.NumberFormat('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(sen) / 100);
const ratePct = (bp: number): string => `${(bp / 100).toFixed(2)}%`;

export const operatingExpenseLabel = (o: PerformanceReport['operatingExpense']): string => {
  const standsFor = o.accountFound
    ? `in place of ${o.account}${o.accountName ? ` ${o.accountName}` : ''}`
    : `${o.account} not in the chart — nothing replaced`;
  return `Operating expense — ${ratePct(o.rateBp)} of sales excluding service (${fmtRm2(o.baseSen)}), ${standsFor}`;
};

export function performanceLayout(r: PerformanceReport, layout: Layout, companyId: number, stored: boolean): PerformanceLayout {
  const baseSen = r.totals.salesSen > 0 ? r.totals.salesSen : null;
  const o = r.operatingExpense;
  const opex: LaidLine = { code: o.account, name: o.accountName ?? o.account, label: operatingExpenseLabel(o), amountSen: o.amountSen };
  const block = (key: string): LayoutItem[] => layout.blocks[key] ?? [];
  return {
    stored,
    baseSen,
    otherIncome: layOutBlock(block('otherIncome'), r.otherIncome, companyId, baseSen),
    expenses: layOutBlock(block('expenses'), [opex, ...r.otherExpenses], companyId, baseSen),
  };
}
