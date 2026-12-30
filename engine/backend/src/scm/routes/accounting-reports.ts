// ----------------------------------------------------------------------------
// accounting-reports — the standard statements (GL redesign item 6, owner
// 2026-09-05: 你可以做一个 standard P&L 先…balance sheet 同理; layout will be
// iterated with him later, the NUMBERS ship now).
//
// Both read ONE source — v_gl_entries (posted, on neither side of a reversal
// pair; acc/reversal-pairs.ts) — so they can
// never disagree with the Journal/GL/TB tabs beside them, and both CLASSIFY
// BY SECTION (owner 2026-09-06, the AutoCount tree stored on scm.accounts —
// 你先帮我分类,然后我自己还能调动: drag an account on the chart page and the
// statements follow it, the way AutoCount's do). The vocabulary's one home is
// lib/account-sections.ts; a row the chart has not sectioned (older than the
// migration, or a code the chart no longer carries) takes the default shelf
// for its type — the same rule the migration seeded with.
//
//   Trading income   SALES + SALES ADJUSTMENTS
//   Cost of sales    COST OF GOODS SOLD — purchases by group, returns,
//                    carriage AND the month-close pair (620 closing / its
//                    reversal), so gross profit already reads purchases +
//                    opening − closing without this file doing any stock
//                    arithmetic of its own.
//   Gross profit     the difference
//   Other income     OTHER INCOMES + EXTRA-ORDINARY INCOME
//   Expenses         EXPENSES
//   Profit before tax
//   Taxation         TAXATION (shown only when something posted there)
//   Net profit
//
// Since 2026-09-15 (docs/bugs/0911) the P&L ALSO hands the same figures
// back arranged on the report's LAYOUT — the owner's tree of categories
// (acc/report-layout.ts; one tree per report, shared by every company,
// ticked per company), each line and subtotal with its % of sales. The flat
// section lists stay as they were: the layout only groups, orders and names;
// the section still decides the block, so the totals are the same money.
//
// The balance sheet is the same read cut at a date, grouped by the section's
// type (assets / liabilities / equity — every line still names its section,
// in AutoCount order, for the layout round to come), with the cumulative P&L
// to that date shown inside equity as current earnings — and its own
// self-check line: assets − liabilities − equity − earnings must be exactly
// zero or the report says so in red rather than pretending.
//
// STOCK (owner 2026-09-21: by right 抓的就是 live 的 closing stock — 报表选
// 8月31号就应该显示当时 stock 拥有的 amount, 9月21号就应该是 9月21号). The
// stock lines do NOT come from the GL's month-close pair: they come from the
// stock engine as of the date (acc/stock-close.ts, the same replay the close
// books from — owned goods, by bucket). The P&L prints Opening stock (the
// engine the day before the range) and Closing stock (the engine on its last
// day), one line per bucket on the bucket's own accounts; the balance sheet's
// STOCK is the engine as at its date. The GL's own 330 / 600 / 620 lines are
// set aside so nothing counts twice, and the earnings figure is adjusted by
// the same difference, so the self-check still reads zero. What they leave
// when a pair has one side only stays a cost (ledgerStockLeft). At a month-end
// the close has booked, engine and ledger are the same number; anywhere
// else (the open month, a mid-month date) the closing is flagged
// PROVISIONAL — it is what the shelves hold today, not yet a journal.
//
// BUILDERS (2026-09-21, the Dashboard): each statement is a pure-ish builder
// — buildPnl, buildBalanceSheet — over a ReportSources object that says
// where the reads come from. The routes hand it the database (dbSources);
// the Dashboard, which builds a statement per period, preloads the ledger
// and the stock engine once and answers from memory. Either way the figures
// are produced by the SAME function, so a card can never disagree with its
// report.
// ----------------------------------------------------------------------------

import { isDepartmentDefault, loadSubDepartments } from '../../conts/sub-departments';
import { canReadBooks } from '../lib/houzs-perms';
import { requireActiveCompanyId } from '../lib/companyScope';
import { mapBounded } from '../lib/concurrency';
import { paginateAll } from '../lib/paginate-all';
import { ACCOUNT_SECTIONS, defaultSectionFor } from '../lib/account-sections';
import { layOutBlock, type LaidNode, type ReportKey } from '../../acc/report-layout';
import { countsInTheBooks } from '../../acc/reversal-pairs';
import { allowedIds, resolveLayout, type ResolvedLayout } from './accounting-report-layouts';
import { BAD_DEPARTMENT, departmentQuery, resolveRoles, STOCK_BUCKET_ROLES, type AccountRole, type Department } from '../../acc/rules';
import { stockValueByBucketAsOf } from '../../acc/stock-close';
import { STOCK_BUCKETS, type StockBucket } from '../lib/stock-bucket';
import { fiscalYearStart, loadLedgerSettings, type LedgerSettings } from '../../acc/ledger-settings';

const requirePerm = (c: any): boolean => canReadBooks(c);
const NO_PERM = { error: "You don't have permission to read the financial statements." };

export type AccountRow = { account_code: string; account_name?: string | null; account_type: string; section: string | null };
export type SumRow = { code: string; name: string; type: string; drSen: number; crSen: number };
/** Conts (finance, 21 Dec 2026): the same sums for the lines tagged to one department and sub-department. */
export type SumPart = { department: string | null; subDepartmentId: string | null; sums: SumRow[] };

/** Sum the GL lines the books count per account inside [from, to] — posted,
    and on neither side of a reversal pair (docs/bugs/0923: a contra dated in
    a later month is not that month's movement). Shared with the Performance
    P&L (accounting-performance.ts), whose expense side is this read cut to
    the EXPENSES section. */
export async function loadSums(
  sb: any,
  companyId: number,
  from: string | null,
  to: string | null,
  /** Conts (spec 3.5): only this department's lines; null = the whole company. */
  department: Department | null = null,
  /** Conts (SOP 1.1): only this sub-department's lines; a built-in one also takes its department's lines naming none. */
  sub: SubFilter | null = null,
): Promise<{ ok: true; sums: SumRow[]; parts: SumPart[] } | { ok: false; reason: string }> {
  const reads = await mapBounded(readWindows(from, to), 6, (w) => paginateAll((f, t) => {
    let q = sb.from('v_gl_entries')
      .select('account_code, account_name, account_type, debit_sen, credit_sen, posted, reversed, reversed_by_je, department, sub_department_id')
      .eq('company_id', companyId);
    if (w.from) q = q.gte('entry_date', w.from);
    if (w.to) q = q.lte('entry_date', w.to);
    if (department) q = q.eq('department', department);
    if (sub) q = sub.builtIn ? q.or(`sub_department_id.eq.${sub.id},sub_department_id.is.null`) : q.eq('sub_department_id', sub.id);
    return q.range(f, t);
  }));
  const error = reads.find((r) => r.error)?.error;
  if (error) return { ok: false, reason: (error as { message?: string }).message ?? String(error) };
  const rows = reads.flatMap((r) => (r.data ?? []) as Array<Record<string, unknown>>);
  return { ok: true, sums: sumGlRows(rows), parts: sumParts(rows) };
}

/** Conts (finance, 21 Dec 2026, Year to date): a range cut into its months, 24 pieces at most. A year of the ledger is more
    lines than one paginateAll reads (it stops at 50,000 and says nothing), and each page of one long read would sort the
    whole year again. */
export function readWindows(from: string | null, to: string | null): Array<{ from: string | null; to: string | null }> {
  if (!from || !to || from > to) return [{ from, to }];
  const monthOf = (date: string): number => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const startOf = (month: number): string => `${String(Math.floor(month / 12)).padStart(4, '0')}-${String((month % 12) + 1).padStart(2, '0')}-01`;
  const first = monthOf(from);
  const months = monthOf(to) - first + 1;
  const step = Math.ceil(months / 24);
  return Array.from({ length: Math.ceil(months / step) }, (_, i) => {
    const end = dayBefore(startOf(first + (i + 1) * step));
    return { from: i === 0 ? from : startOf(first + i * step), to: end < to ? end : to };
  });
}

/** The per-account sums of GL rows the books count — the fold loadSums
    makes, exported so a caller holding the rows already (the Dashboard)
    sums them the same way. */
export function sumGlRows(rows: Array<Record<string, unknown>>): SumRow[] {
  const at = new Map<string, SumRow>();
  for (const r of rows) {
    if (!countsInTheBooks(r as { posted?: boolean | null; reversed?: boolean | null; reversed_by_je?: string | null })) continue;
    const code = String(r.account_code);
    const cur = at.get(code) ?? { code, name: String(r.account_name ?? code), type: String(r.account_type ?? ''), drSen: 0, crSen: 0 };
    cur.drSen += Number(r.debit_sen ?? 0);
    cur.crSen += Number(r.credit_sen ?? 0);
    at.set(code, cur);
  }
  return [...at.values()].sort((a, b) => a.code.localeCompare(b.code));
}

/** Conts: GL rows summed per account for each department and sub-department they name, so the parts add up to sumGlRows. */
export function sumParts(rows: Array<Record<string, unknown>>): SumPart[] {
  const at = new Map<string, { department: string | null; subDepartmentId: string | null; rows: Array<Record<string, unknown>> }>();
  for (const r of rows) {
    const department = r.department == null ? null : String(r.department);
    const subDepartmentId = r.sub_department_id == null ? null : String(r.sub_department_id);
    const key = JSON.stringify([department, subDepartmentId]);
    const part = at.get(key) ?? { department, subDepartmentId, rows: [] };
    part.rows.push(r);
    at.set(key, part);
  }
  return [...at.values()].map(({ rows: own, ...tag }) => ({ ...tag, sums: sumGlRows(own) }));
}

/** The chart of the active company, read once per report. */
export async function loadAccounts(sb: any, companyId: number): Promise<{ ok: true; accounts: AccountRow[] } | { ok: false; reason: string }> {
  const { data, error } = await sb.from('accounts').select('account_code, account_name, account_type, section').eq('company_id', companyId);
  if (error) return { ok: false, reason: String((error as { message?: string }).message ?? error) };
  return { ok: true, accounts: (data ?? []) as AccountRow[] };
}

/** Where each summed account sits: its stored section, else the default
    shelf for its type (a row older than the migration, or a code the chart
    no longer carries). */
export function sectionResolver(accounts: AccountRow[]): (r: SumRow) => string {
  const stored = new Map(accounts.map((a) => [a.account_code, a.section]));
  return (r) => stored.get(r.code) ?? defaultSectionFor(r.type, r.code);
}

const SECTION_ORDER = new Map(ACCOUNT_SECTIONS.map((s, i) => [s.section, i]));
const sectionsOfType = (type: string): string[] => ACCOUNT_SECTIONS.filter((s) => s.type === type).map((s) => s.section);

type Sectioned = { r: SumRow; section: string };
export type ReportLine = { code: string; name: string; section: string; amountSen: number };

const lines = (rows: Sectioned[], amount: (r: SumRow) => number): ReportLine[] =>
  rows.map((x) => ({ code: x.r.code, name: x.r.name, section: x.section, amountSen: amount(x.r) }))
    .filter((l) => l.amountSen !== 0)
    .sort((a, b) => ((SECTION_ORDER.get(a.section) ?? 99) - (SECTION_ORDER.get(b.section) ?? 99)) || a.code.localeCompare(b.code));
const total = (ls: ReportLine[]): number => ls.reduce((s, l) => s + l.amountSen, 0);
const inSections = (rows: Sectioned[], sections: string[]): Sectioned[] => rows.filter((x) => sections.includes(x.section));

const credit = (r: SumRow): number => r.crSen - r.drSen;
const debit = (r: SumRow): number => r.drSen - r.crSen;

/* ── Where a statement reads from ───────────────────────────────────────── */

type Fail = { ok: false; reason: string };
/* The PostgREST client is untyped throughout the acc layer; borrow its type rather than write any. */
type Sb = Parameters<typeof resolveRoles>[0];

/** The reads a statement makes, behind one door. */
export type ReportSources = {
  sums: (from: string | null, to: string | null) => Promise<{ ok: true; sums: SumRow[]; parts?: SumPart[] } | Fail>;
  accounts: () => Promise<{ ok: true; accounts: AccountRow[] } | Fail>;
  roles: () => Promise<Record<AccountRole, string>>;
  /** The stock engine as of END OF a date, per bucket. */
  stockByBucket: (date: string) => Promise<{ ok: true; buckets: Record<StockBucket, number>; totalSen: number } | Fail>;
  /** Whether the ledger carries an active STOCKADJ closing entry for the month ending on `monthEnd`. */
  closingBooked: (monthEnd: string) => Promise<{ ok: true; booked: boolean } | Fail>;
  layout: (report: ReportKey) => Promise<({ ok: true } & ResolvedLayout) | Fail>;
  /** The ledger settings — the fiscal year end month the balance sheet splits earnings at (spec 3.7). */
  ledger: () => Promise<{ ok: true; settings: LedgerSettings } | Fail>;
};

/** One sub-department to read (SOP 1.1); `builtIn`: its department's lines naming none count as it. */
export type SubFilter = { id: string; builtIn: boolean };

/** Whether a part of the company has the stock. It is the supply chain's (Conts, spec 3.5), so Rental and Shared hold none, and
    of the supply chain's teams it is with the one its lines naming none read as: the teams add up to the department. */
const holdsStock = (department: Department | null, sub: SubFilter | null): boolean => (!department || department === 'supply') && (!sub || sub.builtIn);

/** The database, as the routes read it. */
export const dbSources = (sb: Sb, companyId: number, layoutIds: number[], department: Department | null = null, sub: SubFilter | null = null): ReportSources => ({
  sums: (from, to) => loadSums(sb, companyId, from, to, department, sub),
  accounts: () => loadAccounts(sb, companyId),
  roles: () => resolveRoles(sb, companyId),
  stockByBucket: (date) => (holdsStock(department, sub)
    ? stockValueByBucketAsOf(sb, companyId, date)
    : Promise.resolve({ ok: true as const, buckets: { customer: 0, display: 0, service: 0 }, totalSen: 0 })),
  closingBooked: async (monthEnd) => {
    /* A closing of none is never provisional. */
    if (!holdsStock(department, sub)) return { ok: true, booked: true };
    const { data, error } = await sb.from('journal_entries')
      .select('id, reversed')
      .eq('company_id', companyId).eq('source_type', 'STOCKADJ').eq('source_doc_no', `STOCKADJ-${companyId}-${monthEnd.slice(0, 7)}`);
    if (error) return { ok: false, reason: `closing entry: ${error.message}` };
    return { ok: true, booked: ((data ?? []) as Array<{ reversed: boolean | null }>).some((j) => !j.reversed) };
  },
  layout: (report) => resolveLayout(sb, layoutIds, report),
  ledger: async () => {
    const r = await loadLedgerSettings(sb, companyId);
    return r.ok ? r : { ok: false, reason: 'The ledger settings could not be read.' };
  },
});

/* ── The stock lines, from the engine ─────────────────────────────────────── */

/** The day before a date, YYYY-MM-DD. */
const dayBefore = (iso: string): string => new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
/** The last day of a date's month, YYYY-MM-DD. */
const monthEndOf = (iso: string): string => {
  const [y, m] = iso.split('-').map(Number) as [number, number];
  return `${iso.slice(0, 7)}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, '0')}`;
};
/** The name a stock line prints when the chart has no row for its code yet (the seed not run). */
const STOCK_ROLE_NAMES: Partial<Record<AccountRole, string>> = {
  INVENTORY_CUSTOMER: 'STOCK - CUSTOMER', INVENTORY_DISPLAY: 'STOCK - DISPLAY', INVENTORY_SERVICE: 'STOCK - SERVICE',
  OPENING_STOCK_CUSTOMER: 'STOCKS AT THE BEGINNING OF YEAR - CUSTOMER', OPENING_STOCK_DISPLAY: 'STOCKS AT THE BEGINNING OF YEAR - DISPLAY', OPENING_STOCK_SERVICE: 'STOCKS AT THE BEGINNING OF YEAR - SERVICE',
  CLOSING_STOCK_CUSTOMER: 'STOCKS AT THE END OF YEAR - CUSTOMER', CLOSING_STOCK_DISPLAY: 'STOCKS AT THE END OF YEAR - DISPLAY', CLOSING_STOCK_SERVICE: 'STOCKS AT THE END OF YEAR - SERVICE',
};
/** Every code the ledger books stock on — the legacy one-account pair and the nine bucket accounts. */
const stockCodesOf = (roles: Record<AccountRole, string>): Set<string> => new Set([
  roles.INVENTORY, roles.CLOSING_STOCK,
  ...STOCK_BUCKETS.flatMap((b) => [roles[STOCK_BUCKET_ROLES[b].inventory], roles[STOCK_BUCKET_ROLES[b].opening], roles[STOCK_BUCKET_ROLES[b].closing]]),
]);

type StockLines = {
  /** What the range OPENED on (the engine the day before it) and CLOSED on (the engine on its last day), per bucket. */
  opening: Record<StockBucket, number>; closing: Record<StockBucket, number>;
  /** The engine's total on the last day — what the balance sheet's stock reads. */
  closingTotalSen: number;
  /** True unless the ledger has booked a closing for that very month-end. */
  closingProvisional: boolean;
  roles: Record<AccountRole, string>;
  codes: Set<string>;
};

/** The engine's opening and closing per bucket for [from, to]; a null from = since always (no opening). */
async function loadStockLines(src: ReportSources, from: string | null, to: string): Promise<{ ok: true; stock: StockLines } | Fail> {
  const roles = await src.roles();
  const [openingR, closingR] = await Promise.all([
    from ? src.stockByBucket(dayBefore(from)) : Promise.resolve({ ok: true as const, buckets: { customer: 0, display: 0, service: 0 }, totalSen: 0 }),
    src.stockByBucket(to),
  ]);
  if (!openingR.ok) return { ok: false, reason: `opening stock: ${openingR.reason}` };
  if (!closingR.ok) return { ok: false, reason: `closing stock: ${closingR.reason}` };
  /* Booked = an active STOCKADJ closing entry for the month AND the date is that month's end. */
  let booked = false;
  if (to === monthEndOf(to)) {
    const b = await src.closingBooked(to);
    if (!b.ok) return { ok: false, reason: b.reason };
    booked = b.booked;
  }
  return { ok: true, stock: { opening: openingR.buckets, closing: closingR.buckets, closingTotalSen: closingR.totalSen, closingProvisional: !booked, roles, codes: stockCodesOf(roles) } };
}

/** Conts (28 Dec 2026): what the ledger's own stock lines leave. A month's close is a pair on these accounts and leaves nothing.
    The opening entry has AutoCount's opening stock with no closing stock against it: a cost of the year it was used up in. */
const ledgerStockLeft = (sums: SumRow[], stock: StockLines): ReportLine[] => {
  const own = lines(sums.filter((r) => stock.codes.has(r.code)).map((r) => ({ r, section: 'COST OF GOODS SOLD' })), debit);
  return total(own) === 0 ? [] : own;
};

/** A stock line on the statement: the role's account, its chart name (or the role's own when the chart lacks the row). */
const stockLine = (stock: StockLines, names: Map<string, string>, role: AccountRole, section: string, amountSen: number): ReportLine => {
  const code = stock.roles[role];
  return { code, name: names.get(code) ?? STOCK_ROLE_NAMES[role] ?? code, section, amountSen };
};
/** The P&L's stock lines, in bucket order: the openings (debits), then the closings (credits). */
const stockPnlLines = (stock: StockLines, names: Map<string, string>): ReportLine[] => [
  ...STOCK_BUCKETS.filter((b) => stock.opening[b] !== 0).map((b) => stockLine(stock, names, STOCK_BUCKET_ROLES[b].opening, 'COST OF GOODS SOLD', stock.opening[b])),
  ...STOCK_BUCKETS.filter((b) => stock.closing[b] !== 0).map((b) => stockLine(stock, names, STOCK_BUCKET_ROLES[b].closing, 'COST OF GOODS SOLD', -stock.closing[b])),
];

/* ── The P&L ─────────────────────────────────────────────────────────────── */

export type PnlTotals = {
  tradingIncomeSen: number; costOfSalesSen: number; grossProfitSen: number; otherIncomeSen: number;
  expensesSen: number; profitBeforeTaxSen: number; taxationSen: number; netProfitSen: number;
};
export type PnlReport = {
  from: string; to: string;
  tradingIncome: ReportLine[]; costOfSales: ReportLine[]; otherIncome: ReportLine[]; expenses: ReportLine[]; taxation: ReportLine[];
  /** The closing stock is the engine's as of `to`; provisional until the close books that month-end. */
  stock: { closingProvisional: boolean; asOf: string };
  layout: { stored: boolean; baseSen: number | null; tradingIncome: LaidNode[]; costOfSales: LaidNode[]; otherIncome: LaidNode[]; expenses: LaidNode[]; taxation: LaidNode[] };
  totals: PnlTotals;
  /** Conts (finance, 21 Dec 2026): the totals of each department and sub-department the lines are tagged to, which add up to
      `totals`; the stock lines are the supply chain's. Absent when the source has no parts (the Dashboard). */
  departments?: Array<{ department: string | null; subDepartmentId: string | null; totals: PnlTotals }>;
};

type PnlBlocks = Pick<PnlReport, 'tradingIncome' | 'costOfSales' | 'otherIncome' | 'expenses' | 'taxation'>;

/** The P&L's five blocks from account sums; `stockLines` close the cost of sales. */
const pnlBlocks = (sums: SumRow[], stock: StockLines, secOf: (r: SumRow) => string, stockLines: ReportLine[]): PnlBlocks => {
  /* The GL's own stock lines are set aside, but for what they leave: the engine's take their place. */
  const rows: Sectioned[] = sums.filter((r) => !stock.codes.has(r.code)).map((r) => ({ r, section: secOf(r) }));
  return {
    tradingIncome: lines(inSections(rows, ['SALES', 'SALES ADJUSTMENTS']), credit),
    costOfSales: [...lines(inSections(rows, ['COST OF GOODS SOLD']), debit), ...ledgerStockLeft(sums, stock), ...stockLines],
    otherIncome: lines(inSections(rows, ['OTHER INCOMES', 'EXTRA-ORDINARY INCOME']), credit),
    expenses: lines(inSections(rows, ['EXPENSES']), debit),
    taxation: lines(inSections(rows, ['TAXATION']), debit),
  };
};

const pnlTotals = (b: PnlBlocks): PnlTotals => {
  const grossProfitSen = total(b.tradingIncome) - total(b.costOfSales);
  const profitBeforeTaxSen = grossProfitSen + total(b.otherIncome) - total(b.expenses);
  return {
    tradingIncomeSen: total(b.tradingIncome),
    costOfSalesSen: total(b.costOfSales),
    grossProfitSen,
    otherIncomeSen: total(b.otherIncome),
    expensesSen: total(b.expenses),
    profitBeforeTaxSen,
    taxationSen: total(b.taxation),
    netProfitSen: profitBeforeTaxSen - total(b.taxation),
  };
};

/** The P&L for [from, to] — the route's figures, and the Dashboard's. */
export async function buildPnl(src: ReportSources, companyId: number, from: string, to: string): Promise<{ ok: true; report: PnlReport } | Fail> {
  const [sums, accs, laid, stockR] = await Promise.all([
    src.sums(from, to),
    src.accounts(),
    src.layout('pnl'),
    loadStockLines(src, from, to),
  ]);
  if (!sums.ok) return { ok: false, reason: sums.reason };
  if (!accs.ok) return { ok: false, reason: accs.reason };
  if (!laid.ok) return { ok: false, reason: laid.reason };
  if (!stockR.ok) return { ok: false, reason: stockR.reason };
  const stock = stockR.stock;
  const secOf = sectionResolver(accs.accounts);
  const names = new Map(accs.accounts.map((a) => [a.account_code, a.account_name ?? a.account_code]));
  const stockLines = stockPnlLines(stock, names);
  const blocks = pnlBlocks(sums.sums, stock, secOf, stockLines);
  const { tradingIncome, costOfSales, otherIncome, expenses, taxation } = blocks;

  /* Every % on the P&L is of sales — nothing to divide by means no %. */
  const baseSen = total(tradingIncome) !== 0 ? total(tradingIncome) : null;
  const onTree = (block: string, ls: ReportLine[]): LaidNode[] =>
    layOutBlock(laid.layout.blocks[block] ?? [], ls, companyId, baseSen);

  return {
    ok: true,
    report: {
      from, to,
      tradingIncome, costOfSales, otherIncome, expenses, taxation,
      stock: { closingProvisional: stock.closingProvisional, asOf: to },
      layout: {
        stored: laid.stored,
        baseSen,
        tradingIncome: onTree('tradingIncome', tradingIncome),
        costOfSales: onTree('costOfSales', costOfSales),
        otherIncome: onTree('otherIncome', otherIncome),
        expenses: onTree('expenses', expenses),
        taxation: onTree('taxation', taxation),
      },
      totals: pnlTotals(blocks),
      ...(sums.parts ? { departments: departmentTotals(sums.parts, stock, secOf, stockLines) } : {}),
    },
  };
}

/** Each part's totals, worked as the whole's; the stock lines on the supply chain's lines that name no sub-department. */
const departmentTotals = (parts: SumPart[], stock: StockLines, secOf: (r: SumRow) => string, stockLines: ReportLine[]): PnlReport['departments'] => {
  const hasStock = (p: SumPart): boolean => p.department === 'supply' && p.subDepartmentId === null;
  const all = stockLines.length === 0 || parts.some(hasStock) ? parts : [...parts, { department: 'supply', subDepartmentId: null, sums: [] }];
  return all.map((p) => ({
    department: p.department, subDepartmentId: p.subDepartmentId,
    totals: pnlTotals(pnlBlocks(p.sums, stock, secOf, hasStock(p) ? stockLines : [])),
  }));
};

/* ── GET /accounting/reports/pnl?from=YYYY-MM-DD&to=YYYY-MM-DD ────────────── */
export const pnlReport = async (c: any): Promise<Response> => {
  if (!requirePerm(c)) return c.json(NO_PERM, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const from = String(c.req.query('from') ?? '').trim();
  const to = String(c.req.query('to') ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
    return c.json({ error: 'bad_range', message: 'from and to must be YYYY-MM-DD.' }, 400);
  }
  let department = departmentQuery(c.req.query('department'));
  if (department === false) return c.json(BAD_DEPARTMENT, 400);
  const sb = c.get('supabase');
  /* Conts (SOP 1.1): one sub-department's P&L; its department follows from it. */
  let sub: SubFilter | null = null;
  const subId = String(c.req.query('subDepartment') ?? '').trim();
  if (subId) {
    const list = await loadSubDepartments(sb, co.companyId);
    if (!list.ok) return c.json({ error: 'load_failed', reason: list.error }, 500);
    const s = list.list.find((x) => x.id === subId);
    if (!s) return c.json({ error: 'bad_sub_department', message: 'Choose a department from the list.' }, 400);
    department = s.department;
    sub = { id: s.id, builtIn: isDepartmentDefault(s) };
  }
  const r = await buildPnl(dbSources(sb, co.companyId, allowedIds(c), department, sub), co.companyId, from, to);
  if (!r.ok) return c.json({ error: 'load_failed', reason: r.reason }, 500);
  return c.json(r.report);
};

/* ── The balance sheet ───────────────────────────────────────────────────── */

export type BalanceSheetReport = {
  asOf: string;
  assets: ReportLine[]; liabilities: ReportLine[]; equity: ReportLine[];
  stock: { closingProvisional: boolean; asOf: string };
  layout: { stored: boolean; baseSen: number | null; assets: LaidNode[]; liabilities: LaidNode[]; equity: LaidNode[] };
  /** earningsSen = retainedEarningsSen (before this fiscal year) + currentYearEarningsSen (spec 3.7). */
  totals: { assetsSen: number; liabilitiesSen: number; equitySen: number; earningsSen: number; retainedEarningsSen: number; currentYearEarningsSen: number; checkSen: number };
};

/** The balance sheet as at `asOf` — the route's figures, and the Dashboard's;
    `stockTotalSen` is the engine's stock on that date, for a caller that
    wants it apart from the asset lines. */
export async function buildBalanceSheet(src: ReportSources, companyId: number, asOf: string): Promise<{ ok: true; report: BalanceSheetReport; stockTotalSen: number } | Fail> {
  const ledger = await src.ledger();
  if (!ledger.ok) return { ok: false, reason: ledger.reason };
  /* The fiscal year (spec 3.7): earnings before its first day are retained, the rest is this year's. */
  const priorEnd = dayBefore(fiscalYearStart(asOf, ledger.settings.fiscalYearEndMonth));
  const [sums, accs, laid, stockR, priorSums, priorStock] = await Promise.all([
    src.sums(null, asOf),
    src.accounts(),
    src.layout('balance_sheet'),
    loadStockLines(src, null, asOf),
    src.sums(null, priorEnd),
    src.stockByBucket(priorEnd),
  ]);
  if (!sums.ok) return { ok: false, reason: sums.reason };
  if (!accs.ok) return { ok: false, reason: accs.reason };
  if (!laid.ok) return { ok: false, reason: laid.reason };
  if (!stockR.ok) return { ok: false, reason: stockR.reason };
  if (!priorSums.ok) return { ok: false, reason: priorSums.reason };
  if (!priorStock.ok) return { ok: false, reason: `retained stock: ${priorStock.reason}` };
  const stock = stockR.stock;
  const secOf = sectionResolver(accs.accounts);
  const names = new Map(accs.accounts.map((a) => [a.account_code, a.account_name ?? a.account_code]));
  /* The GL's own stock lines are set aside — on the asset side AND inside
     earnings, where the close's pair moves the same money — and the engine's
     stand in their place on both, so the sheet still balances. */
  const rows: Sectioned[] = sums.sums.filter((r) => !stock.codes.has(r.code)).map((r) => ({ r, section: secOf(r) }));
  const stockAssetLines = STOCK_BUCKETS.filter((b) => stock.closing[b] !== 0)
    .map((b) => stockLine(stock, names, STOCK_BUCKET_ROLES[b].inventory, 'CURRENT ASSETS', stock.closing[b]));

  const assets = [...lines(inSections(rows, sectionsOfType('ASSET')), debit), ...stockAssetLines];
  const liabilities = lines(inSections(rows, sectionsOfType('LIABILITY')), credit);
  const equity = lines(inSections(rows, sectionsOfType('EQUITY')), credit);
  /* Every ringgit the P&L has recognised to this date lives in equity as the
     period's earnings — that is what makes the sheet balance under double
     entry, and splitting it out is how the standard statement reads. */
  const earningsSen = inSections(rows, sectionsOfType('INCOME')).reduce((s, x) => s + credit(x.r), 0)
    - inSections(rows, sectionsOfType('EXPENSE')).reduce((s, x) => s + debit(x.r), 0)
    /* The engine's closing stock is the stock effect on earnings to this date — the GL's pair was taken out of `rows` above. */
    + stock.closingTotalSen - total(ledgerStockLeft(sums.sums, stock));
  /* Retained: the same sum to the day before the fiscal year, with the stock as it stood that day. */
  const priorRows: Sectioned[] = priorSums.sums.filter((r) => !stock.codes.has(r.code)).map((r) => ({ r, section: secOf(r) }));
  const retainedEarningsSen = inSections(priorRows, sectionsOfType('INCOME')).reduce((s, x) => s + credit(x.r), 0)
    - inSections(priorRows, sectionsOfType('EXPENSE')).reduce((s, x) => s + debit(x.r), 0)
    + priorStock.totalSen - total(ledgerStockLeft(priorSums.sums, stock));
  const currentYearEarningsSen = earningsSen - retainedEarningsSen;

  const assetsSen = total(assets);
  const liabilitiesSen = total(liabilities);
  const equitySen = total(equity);
  /* Every % on the balance sheet is of total assets, both sides (owner
     2026-09-14: balance sheet 也需要) — nothing to divide by means no %. */
  const baseSen = assetsSen !== 0 ? assetsSen : null;
  const onTree = (block: string, ls: ReportLine[]): LaidNode[] =>
    layOutBlock(laid.layout.blocks[block] ?? [], ls, companyId, baseSen);
  return {
    ok: true,
    stockTotalSen: stock.closingTotalSen,
    report: {
      asOf,
      assets, liabilities, equity,
      stock: { closingProvisional: stock.closingProvisional, asOf },
      layout: {
        stored: laid.stored,
        baseSen,
        assets: onTree('assets', assets),
        liabilities: onTree('liabilities', liabilities),
        equity: onTree('equity', equity),
      },
      totals: {
        assetsSen, liabilitiesSen, equitySen, earningsSen, retainedEarningsSen, currentYearEarningsSen,
        /* 0 or the ledger is broken — shown, never absorbed. */
        checkSen: assetsSen - liabilitiesSen - equitySen - earningsSen,
      },
    },
  };
}

/* ── GET /accounting/reports/balance-sheet?asOf=YYYY-MM-DD ────────────────── */
export const balanceSheetReport = async (c: any): Promise<Response> => {
  if (!requirePerm(c)) return c.json(NO_PERM, 403);
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const asOf = String(c.req.query('asOf') ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
    return c.json({ error: 'bad_date', message: 'Enter the date as YYYY-MM-DD.' }, 400);
  }
  const sb = c.get('supabase');
  const r = await buildBalanceSheet(dbSources(sb, co.companyId, allowedIds(c)), co.companyId, asOf);
  if (!r.ok) return c.json({ error: 'load_failed', reason: r.reason }, 500);
  return c.json(r.report);
};
