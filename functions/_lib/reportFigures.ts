/** Finance's own Owner Income Reports as the report's figures (owner_report_figures, 0462). For January to October 2026
 *  the reports finance sent are the record (finance, 9 Dec 2026: "just make the historical data (Jan26 - Oct26) on live
 *  same as the PDFs I provided, everything including page 1 page 2 and page 3 need to be same"); the ERP's own figures
 *  for those months were worked out again from bookings and costs it only partly has. A unit-month with a row here
 *  prints what finance printed:
 *
 *    year   page 2's month row (income, expenses, gross deduction, net income), for every later report of the year too
 *    page1  page 1 of the month's report: nights, occupancy, income, each deduction row, operator, top-up, O2 rows and
 *           payouts, and page 2's TOTAL row as printed (finance's totals are a sen off the months now and then)
 *    grr    page 3, the Guaranteed Rent Subsidy Tracker, and page 1's two GRR lines
 *
 *  A split pair (C-12-10 (A+B)) has its rows on its lead unit, as the report names the pair by its lead. All sen. */
import type { ReportUnit } from './ownerReport';
import type { Query } from './ownerStatement';

export interface FigureYear { gross: number | null; deductions: number | null; operator: number | null; net: number | null }
export interface FigurePage1 {
  /** The unit's name and REF. NO. as finance printed them (CONTINEW-B1605 for B-16-05 (A) and (B) together). */
  code?: string; refNo?: string;
  nights: number; occupancy: number; gross: number;
  deductions: { key: string; quantity: number | null; price: number | null; amount: number }[];
  deductionsTotal: number; net: number; operatorPct: number | null; operatorShare: number;
  guarantee: number; topUp: number; payoutBeforeAdjustments: number;
  adjustments: { description: string; amount: number }[]; netPayout: number;
  yearTotal?: { gross: number; deductions: number; operator: number; net: number };
}
export interface FigureGrr { fromMonth: string; toMonth: string; refNo?: string; cumulative: number; receivedToDate: number; rows: NonNullable<ReportUnit['grr']>['rows'] }
type Row = { unit_id: string; month: string; kind: 'year' | 'page1' | 'grr'; data: unknown };

let ready = false;
/** Whether the table (0462) is there yet, asked until it is, so this code can ship first. */
async function hasTable(q: Query): Promise<boolean> {
  if (!ready) ready = !!(await q<{ ok: boolean }>(`SELECT to_regclass('owner_report_figures') IS NOT NULL AS ok`))[0]?.ok;
  return ready;
}

/** The units' rows for the year up to the report's month. */
export async function loadFigures(q: Query, unitIds: string[], period: string): Promise<Row[]> {
  if (!unitIds.length || !(await hasTable(q))) return [];
  const rows = await q<Row>(`SELECT unit_id, month, kind, data FROM owner_report_figures
    WHERE unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND month >= ? AND month <= ?`,
    JSON.stringify(unitIds), `${period.slice(0, 4)}-01`, period);
  return rows.map(r => ({ ...r, data: typeof r.data === 'string' ? JSON.parse(r.data) : r.data }));
}

/** The unit as finance's report printed it, where finance's figures are kept; else as it is. Run after the year rows,
 *  pairs and the GRR tracker are worked out, before page 2's totals. Returns page 2's TOTAL row when finance's is kept. */
export function applyFigures(u: ReportUnit, rows: Row[], period: string): FigurePage1['yearTotal'] | undefined {
  const mine = rows.filter(r => r.unit_id === u.unitId);
  for (const r of mine.filter(r => r.kind === 'year')) {
    const y = u.year.find(x => x.month === r.month), f = r.data as FigureYear;
    if (y) Object.assign(y, { gross: f.gross, deductions: f.deductions, operator: f.operator, net: f.net, source: 'statement' as const });
  }
  const g = mine.find(r => r.kind === 'grr' && r.month === period)?.data as FigureGrr | undefined;
  if (g) u.grr = { fromMonth: g.fromMonth, toMonth: g.toMonth, refNo: g.refNo ?? u.grr?.refNo ?? `PD${g.fromMonth.slice(2, 4)}-${u.code}`, cumulative: g.cumulative, receivedToDate: g.receivedToDate, rows: g.rows };
  const p = mine.find(r => r.kind === 'page1' && r.month === period)?.data as FigurePage1 | undefined;
  if (!p) return undefined;
  if (p.code) u.code = p.code;
  if (p.refNo) u.refNo = p.refNo;
  Object.assign(u, {
    nights: p.nights, occupancy: p.occupancy, gross: p.gross, deductionsTotal: p.deductionsTotal, net: p.net,
    operatorPct: p.operatorPct, operatorShare: p.operatorShare, guarantee: p.guarantee, topUp: p.topUp,
    payoutBeforeAdjustments: p.payoutBeforeAdjustments, netPayout: p.netPayout,
    adjustments: p.adjustments.map((a, i) => ({ id: `figure-${period}-${i}`, description: a.description, amount: a.amount })),
    deductions: u.deductions.map(d => { const f = p.deductions.find(x => x.key === d.key); return f ? { ...d, quantity: f.quantity, price: f.price, amount: f.amount } : d; }),
  });
  return p.yearTotal;
}
