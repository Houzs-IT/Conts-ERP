/** The Owner Income Report (the owner's own two-page layout): page 1 is one unit's month, page 2 its year to date.
 *  Figures come from the statement as generated (statement_units + statement_lines), so the report shows exactly
 *  what was finalised; earlier months of the year come from their own statements, else are worked out from the
 *  data by the same rules (ownerStatement.ts), else, for months only the owner workbook knows, show what was paid. */
import { DEDUCTIONS, loadInputs, withYearToDate, computeMonth, statementSettings, grrHistory, withGrrUnits, grrPairs, type Query } from './ownerStatement';
import { grrRows, grrSummary } from './grrTracker';
import { monthEndExclusive } from './revenue';
import { companyFrom, type Company } from './letterhead';
import { loadFigures, applyFigures } from './reportFigures';
import { incomeKindOf, type IncomeKind } from '../../src/lib/statementTerms';

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** One apartment the ERP has as two units, a second listing beside it, that finance's report prints as one (its
 *  October 2026 report of SKYLINE-A4712 counts the bookings of 'SKYLINE KL A-47-12 (2)' with A-47-12's). The lead first. */
const SAME_UNIT: string[][] = [['hp-unit-69e602e5d1f1ac31ef841ded', 'hp-unit-6a9e6a2bbc31a704516e8906']];

/** 'Trion KL (2)' + 'A35-03A' -> 'TRION-A3503A', the way the owner workbook names units. */
export function unitCode(propertyName: string, unitNumber: string): string {
  const words = propertyName.toUpperCase().replace(/\(.*?\)/g, ' ').split(/\s+/).filter(Boolean);
  const tag = propertyName.includes('&') ? words.join(' ') : words[0] === 'THE' || (words[0]?.length ?? 0) <= 2 ? words.slice(0, 2).join(' ') : words[0] ?? '';
  return `${tag}-${unitNumber.toUpperCase().replace(/[\s-]/g, '')}`;
}

export type { Company } from './letterhead';

/** The terms printed on the owner's own report (Sep 2026 sample), used until Settings > Owner Income Report saves others. */
export const DEFAULT_MONTHLY_TERMS = [
  'Rental/booking revenue is based on actual confirmed stays during the billing month.',
  'Cleaning, utilities, maintenance, and other expenses are deducted as per agreed service terms.',
  'Owner payouts will be processed and transferred by the 7 working day of the following month, unless delayed by force majeure or third-party platform settlement.',
  'Any discrepancies or disputes regarding the report must be raised in writing within 7 days of receiving the statement. After this period, the report is deemed accepted.',
  'This report is confidential and is intended solely for the property owner. It may not be shared or disclosed to third parties without written consent from The Conts Sdn Bhd.',
].join('\n');
export const DEFAULT_YEAR_TERMS = [
  'All monthly payouts have been made based on verified reports. This annual summary is for owner reference and may be used for internal financial review or tax preparation.',
  'Any income or cost adjustment (e.g., guest refunds, penalty charges, or ad-hoc maintenance) will be reflected in the monthly reports and carried forward into the annual summary accordingly.',
  'This report is confidential and is intended solely for the property owner. It may not be shared or disclosed to third parties without written consent from The Conts Sdn Bhd.',
].join('\n');
export interface ReportSettings { company: Company; paymentTerms: string; monthlyTerms: string[]; yearTerms: string[] }

export async function reportSettings(q: Query): Promise<ReportSettings> {
  const rows = await q<{ key: string; value: string }>(`SELECT key, value FROM settings WHERE key LIKE 'company.%' OR key LIKE 'org.%' OR key LIKE 'report.%'`);
  const m = new Map(rows.map(r => [r.key, r.value]));
  const lines = (v: string | undefined) => (v ?? '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  return {
    // The same details, and the same defaults, as every printed document (letterhead.ts).
    company: companyFrom(m),
    paymentTerms: m.get('report.paymentTerms') ?? '7th every month',
    // Saved empty prints none; never saved prints the owner's own terms.
    monthlyTerms: lines(m.get('report.monthlyTerms') ?? DEFAULT_MONTHLY_TERMS),
    yearTerms: lines(m.get('report.yearTerms') ?? DEFAULT_YEAR_TERMS),
  };
}

export interface ReportRow { key: string; label: string; quantity: number | null; uom: string | null; price: number | null; amount: number }
export interface YearRow { month: string; label: string; gross: number | null; deductions: number | null; operator: number | null; net: number | null; source: 'statement' | 'computed' | 'workbook' | 'none' }
export interface ReportUnit {
  unitId: string; code: string; refNo: string; address: string | null; propertyName: string; unitNumber: string;
  basis: 'share' | 'fixed_rent'; model: string | null; incomeKind: IncomeKind; nights: number; days: number; occupancy: number;
  gross: number; deductions: ReportRow[]; deductionsTotal: number; net: number; operatorPct: number | null; operatorShare: number;
  guarantee: number; topUp: number; fixedRent: number; payoutBeforeAdjustments: number;
  adjustments: { id: string; description: string; amount: number }[]; netPayout: number;
  year: YearRow[]; yearTotal: { gross: number; deductions: number; operator: number; net: number };
  /** A split pair printed as one unit (grr_units, 0457): its units, the lead first. */
  unitIds?: string[];
  /** Package D (PS YGRR): the contract year's Guaranteed Rent Subsidy Tracker (functions/_lib/grrTracker.ts), for page 1 and page 3. */
  grr?: { fromMonth: string; toMonth: string; refNo: string; cumulative: number; receivedToDate: number;
    rows: { month: string; monthlyRental: number | null; grrMonthly: number; lastTotal: number | null; beforeGrr: number | null; owner: number | null; subsidy: number | null }[] };
}
export interface Report {
  statementId: string; period: string; periodEnd: string; state: string; settings: ReportSettings;
  owner: { name: string; phone: string | null; email: string | null };
  units: ReportUnit[];
}

/** Everything the report page prints, for one statement and optionally one of its units. Null if the statement
 *  does not exist. A statement from the owner workbook (paid history) has no unit figures and yields no units. */
export async function buildReport(q: Query, statementId: string, onlyUnit: string | null): Promise<Report | null> {
  const s = (await q<any>(`SELECT s.*, o.display_name, o.legal_name, o.phone, o.email FROM owner_statements s JOIN owners o ON o.id = s.owner_id WHERE s.id = ?`, statementId))[0];
  if (!s) return null;
  // One half of a split pair asked for: the report is the pair's, so both halves are read.
  const onStatement = (await q<{ unit_id: string }>(`SELECT unit_id FROM statement_units WHERE statement_id = ?`, statementId)).map(r => r.unit_id);
  const pairs = await grrPairs(q, onStatement);
  // Every other (A)/(B) unit of the owner's is one unit on the report too (finance, 9 Dec 2026: "any unit that has (A)
  // and (B) need to do the same").
  const inPair = new Set([...pairs.values()].flat());
  const owned = await q<{ id: string; property_id: string; unit_number: string }>(
    `SELECT u.id, u.property_id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number FROM units u WHERE u.owner_id = ?`, s.owner_id);
  for (const [k, ids] of namePairs(owned)) if (ids.some(id => onStatement.includes(id)) && !ids.some(id => inPair.has(id))) pairs.set(k, ids);
  for (const ids of SAME_UNIT) if (ids.some(id => onStatement.includes(id)) && !ids.some(id => inPair.has(id))) pairs.set(`same:${ids[0]}`, ids);
  const wanted = onlyUnit;
  if (wanted && [...pairs.values()].some(ids => ids.includes(wanted))) onlyUnit = null;
  const period = String(s.period_start).slice(0, 7), year = period.slice(0, 4);
  const [settings, units, lines] = await Promise.all([
    reportSettings(q),
    q<any>(`SELECT su.*, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.address, p.name AS property_name FROM statement_units su JOIN units u ON u.id = su.unit_id JOIN properties p ON p.id = u.property_id
            WHERE su.statement_id = ? ${onlyUnit ? 'AND su.unit_id = ?' : ''} ORDER BY p.name, u.unit_number`, ...(onlyUnit ? [statementId, onlyUnit] : [statementId])),
    q<any>(`SELECT * FROM statement_lines WHERE statement_id = ? ORDER BY sort_order`, statementId),
  ]);
  const firstUnit = (await q<{ unit_id: string }>(`SELECT su.unit_id FROM statement_units su JOIN units u ON u.id = su.unit_id JOIN properties p ON p.id = u.property_id
    WHERE su.statement_id = ? ORDER BY p.name, u.unit_number LIMIT 1`, statementId))[0]?.unit_id ?? null;

  const out: ReportUnit[] = [];
  for (const u of units) {
    const mine = lines.filter((l: any) => (l.unit_id ?? firstUnit) === u.unit_id);
    const deductions: ReportRow[] = DEDUCTIONS.map(([key, label, uom]) => {
      const ls = mine.filter((l: any) => l.line_type === 'expense' && l.category === key);
      const amount = -ls.reduce((n: number, l: any) => n + Number(l.amount), 0);
      const amounts = ls.map((l: any) => -Number(l.amount));
      // As the owner's report prints them: cleaning by the session (9 sessions x 80.00); every other row 1 of its unit
      // at the row's total (Additional Deduction 1 tasks 640.00), and 1 with '-' when there is nothing.
      const perUnit = uom === 'sessions';
      const quantity = !ls.length ? 1 : perUnit ? ls.length : 1;
      const price = !ls.length ? null : perUnit ? (amounts.every((a: number) => a === amounts[0]) ? amounts[0] : null) : amount;
      return { key, label, quantity, uom, price, amount };
    });
    const adjustments = mine.filter((l: any) => l.line_type === 'adjustment' && !['guarantee_top_up', 'fixed_rent'].includes(l.category))
      .map((l: any) => ({ id: l.id, description: l.description, amount: Number(l.amount) }));
    const code = unitCode(u.property_name, u.unit_number);
    out.push({
      unitId: u.unit_id, code, refNo: `${period.slice(2, 4)}${period.slice(5, 7)}-${code}`, address: u.address, propertyName: u.property_name, unitNumber: u.unit_number,
      basis: u.basis, model: u.revenue_model ?? null, incomeKind: incomeKindOf(u.revenue_model, mine), nights: Number(u.nights), days: Number(u.days), occupancy: Number(u.days) ? Number(u.nights) / Number(u.days) : 0,
      gross: Number(u.gross_income), deductions, deductionsTotal: Number(u.deductions), net: Number(u.net_income),
      operatorPct: u.owner_pct === null ? null : 100 - Number(u.owner_pct), operatorShare: Number(u.operator_share),
      guarantee: Number(u.guarantee), topUp: Number(u.top_up), fixedRent: Number(u.fixed_rent), payoutBeforeAdjustments: Number(u.payout_before_adjustments),
      // From the lines, so a manual adjustment added after generating (statements/:id/adjust) is on the report too.
      adjustments, netPayout: Number(u.payout_before_adjustments) + adjustments.reduce((n: number, a: { amount: number }) => n + a.amount, 0),
      year: await yearToDate(q, u.unit_id, s.owner_id, period, year),
      yearTotal: { gross: 0, deductions: 0, operator: 0, net: 0 },
    });
  }
  // A split pair is one unit on the owner's report (finance, 9 Dec 2026: "units that have (A) and (B) combine together").
  const pairIds = [...pairs.values()].flat();
  const names = new Map((pairIds.length ? await q<any>(`SELECT u.id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, p.name AS property_name FROM units u JOIN properties p ON p.id = u.property_id
    WHERE u.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(pairIds)) : []).map(r => [r.id, { code: unitCode(r.property_name, r.unit_number), unitNumber: String(r.unit_number) }]));
  // A second listing prints under its apartment's own name.
  for (const ids of SAME_UNIT) { const lead = names.get(ids[0]); if (lead) for (const id of ids.slice(1)) names.set(id, lead); }
  let units2 = mergePairs(out, pairs, names);
  if (wanted && !onlyUnit) units2 = units2.filter(u => (u.unitIds ?? [u.unitId]).includes(wanted));
  out.length = 0; out.push(...units2);
  for (const u of out) if (u.model === 'management_yearly_guarantee') await addGrr(q, u, period);
  // January to October 2026 as finance's own reports printed them, where those are kept (reportFigures.ts, 0462).
  const figures = await loadFigures(q, out.map(u => u.unitId), period);
  for (const u of out) {
    const total = applyFigures(u, figures, period);
    for (const r of u.year) {
      u.yearTotal.gross += r.gross ?? 0; u.yearTotal.deductions += r.deductions ?? 0; u.yearTotal.operator += r.operator ?? 0; u.yearTotal.net += r.net ?? 0;
    }
    if (total) u.yearTotal = { ...total };
  }
  return {
    statementId, period, periodEnd: s.period_end, state: s.state, settings,
    owner: { name: s.legal_name || s.display_name, phone: s.phone || null, email: s.email || null }, units: out,
  };
}

/** Units named 'B-16-05 (A)', 'B-16-05 (B)' in one building: one pair, (A) first. Left apart while a unit named just
 *  'B-16-05' is there too (Trion B-61-06: its guarantee unit and two rooms; finance, 9 Dec 2026: "skip this first"), and
 *  (1)/(2) are not pairs ("regalia dont need"). */
export function namePairs(units: { id: string; property_id: string; unit_number: string }[]): Map<string, string[]> {
  const norm = (x: string) => x.toUpperCase().replace(/\s+/g, '');
  const groups = new Map<string, { id: string; letter: string }[]>();
  for (const u of units) {
    const m = String(u.unit_number ?? '').match(/^(.*?)\s*\(([A-Z])\)\s*$/i);
    if (!m) continue;
    const key = `name:${u.property_id}:${norm(m[1])}`;
    groups.set(key, [...(groups.get(key) ?? []), { id: u.id, letter: m[2].toUpperCase() }]);
  }
  const out = new Map<string, string[]>();
  for (const [key, g] of groups) {
    const base = key.split(':').slice(2).join(':'), property = key.split(':')[1];
    if (g.length < 2 || units.some(u => u.property_id === property && norm(String(u.unit_number ?? '')) === base)) continue;
    out.set(key, g.sort((a, b) => a.letter.localeCompare(b.letter)).map(x => x.id));
  }
  return out;
}

/** 'SKYLINE-C1210(A)' + 'SKYLINE-C1210(B)' -> 'SKYLINE-C1210(A+B)', as finance's report names a pair. */
export function pairName(names: string[]): string {
  // One apartment under two listings (SAME_UNIT): its one name.
  if (new Set(names).size === 1) return names[0] ?? '';
  const m = names.map(n => n.match(/^(.*?)\s*\(([^)]+)\)\s*$/));
  if (m.every(x => x && x[1] === m[0]![1])) return `${m[0]![1]}(${m.map(x => x![2]).join('+')})`;
  return names.join(' + ');
}

/** Each split pair's units as one (finance's C-12-10 (A+B)): nights, days, income, every deduction row, operator's
 *  share, top-up, payout and O2 added together, the year page month by month; the lead's address and model. */
export function mergePairs(units: ReportUnit[], pairs: Map<string, string[]>, names = new Map<string, { code: string; unitNumber: string }>()): ReportUnit[] {
  const out: ReportUnit[] = [];
  const done = new Set<string>();
  const add = (a: number | null, b: number | null) => (a === null && b === null ? null : (a ?? 0) + (b ?? 0));
  for (const u of units) {
    if (done.has(u.unitId)) continue;
    const ids = [...pairs.values()].find(x => x.includes(u.unitId));
    const group = ids ? ids.map(id => units.find(x => x.unitId === id)).filter((x): x is ReportUnit => !!x) : [];
    // A half with nothing on this month's statement still names the pair (the tracker is the pair's).
    if (!ids || ids.length < 2) { out.push(u); continue; }
    // Long-term tenancies stay apart, each its own tenant and rent (finance, 9 Dec 2026: "trion b5606 and trion b6106
    // and regalia dont need combine as they are long term"). So does a managed unit let by the month.
    if (group.some(g => g.incomeKind !== 'stays')) { out.push(u); continue; }
    for (const g of group) done.add(g.unitId);
    const lead = group[0], sum = (k: 'nights' | 'days' | 'gross' | 'deductionsTotal' | 'net' | 'operatorShare' | 'guarantee' | 'topUp' | 'fixedRent' | 'payoutBeforeAdjustments' | 'netPayout') => group.reduce((n, g) => n + g[k], 0);
    const nameOf = (id: string) => names.get(id) ?? { code: units.find(x => x.unitId === id)?.code ?? id, unitNumber: units.find(x => x.unitId === id)?.unitNumber ?? '' };
    const code = pairName(ids.map(id => nameOf(id).code));
    // Rooms let apart, (A) and (B), each have the month's days. One apartment under two listings (SAME_UNIT) has them
    // once, as its listings share its nights (SKYLINE-A4712, November 2026: 26 of 30 nights, 86.67%, not 26 of 60).
    const oneApartment = SAME_UNIT.some(s => s.every(id => ids.includes(id)));
    const nights = sum('nights'), days = oneApartment ? Math.max(...group.map(g => g.days)) : sum('days');
    out.push({
      ...lead, unitIds: ids, code, refNo: `${lead.refNo.slice(0, 4)}-${code}`,
      unitNumber: pairName(ids.map(id => nameOf(id).unitNumber)).replace(/\(.*\)$/, '').trim() || lead.unitNumber,
      nights, days, occupancy: days ? nights / days : 0,
      gross: sum('gross'), deductionsTotal: sum('deductionsTotal'), net: sum('net'), operatorShare: sum('operatorShare'),
      guarantee: sum('guarantee'), topUp: sum('topUp'), fixedRent: sum('fixedRent'), payoutBeforeAdjustments: sum('payoutBeforeAdjustments'), netPayout: sum('netPayout'),
      deductions: lead.deductions.map(r => {
        const rows = group.map(g => g.deductions.find(x => x.key === r.key)!).filter(Boolean);
        const amount = rows.reduce((n, x) => n + x.amount, 0), had = rows.filter(x => x.amount !== 0);
        if (r.uom === 'sessions') {
          const quantity = had.reduce((n, x) => n + (x.quantity ?? 0), 0);
          const price = had.length && had.every(x => x.price !== null && x.price === had[0].price) ? had[0].price : null;
          return { ...r, quantity: quantity || 1, price, amount };
        }
        return { ...r, quantity: 1, price: had.length ? amount : null, amount };
      }),
      adjustments: group.flatMap(g => g.adjustments),
      year: lead.year.map(r => {
        const rows = group.map(g => g.year.find(x => x.month === r.month)!).filter(Boolean);
        return { ...r, gross: rows.reduce<number | null>((n, x) => add(n, x.gross), null), deductions: rows.reduce<number | null>((n, x) => add(n, x.deductions), null),
          operator: rows.reduce<number | null>((n, x) => add(n, x.operator), null), net: rows.reduce<number | null>((n, x) => add(n, x.net), null),
          source: rows.every(x => x.source === 'none') ? 'none' as const : rows.find(x => x.source !== 'none')!.source };
      }),
    });
  }
  return out;
}

/** Package D (PS YGRR): the Guaranteed Rent Subsidy Tracker for the statement's month (page 1's GRR lines and page 3),
 *  this month as the statement has it; and, on page 2, each month of the contract year as the owner had it before O2
 *  (share and top-up; the operator's column is what is left, below 0 in a month topped up), with the income and
 *  deductions the owner workbook paid on where it has them. */
async function addGrr(q: Query, u: ReportUnit, period: string) {
  const [settings, inputs] = await Promise.all([statementSettings(q), loadInputs(q, `${period}-01`, monthEndExclusive(period), { unitId: u.unitId })]);
  const unit = (await withGrrUnits(q, inputs.units, period, period))[0];
  // A split pair (grr_units, 0457) has one tracker, on its lead, for both halves; the other half has none.
  if (!unit || unit.grr_role === 'member') return;
  const h = (await grrHistory(q, [unit], period, settings)).get(u.unitId);
  if (!h) return;
  // A pair is already one unit here (mergePairs): its figures are both halves'.
  const share = u.payoutBeforeAdjustments - u.topUp, received = u.payoutBeforeAdjustments;
  const rows = grrRows(h.year, h.annual, [...h.months, { month: period, share, received }]);
  const sum = grrSummary(rows, period);
  if (!sum) return;
  u.grr = { fromMonth: h.year.fromMonth, toMonth: h.year.toMonth, refNo: `PD${h.year.fromMonth.slice(2, 4)}-${u.code}`, cumulative: sum.cumulative, receivedToDate: sum.receivedToDate, rows };
  const wb = await q<{ month: string; line_type: string; amount: number }>(`
    SELECT substr(s.period_start, 1, 7) AS month, l.line_type, SUM(l.amount) AS amount FROM statement_lines l JOIN owner_statements s ON s.id = l.statement_id
    WHERE s.source = 'owner_workbook' AND l.unit_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) AND l.line_type IN ('gross', 'expense') AND s.period_start >= ? AND s.period_start < ? GROUP BY 1, 2`,
    JSON.stringify(u.unitIds ?? [u.unitId]), `${h.year.fromMonth}-01`, `${period}-01`);
  for (const r of rows) {
    const y = u.year.find(x => x.month === r.month);
    if (!y || r.owner == null) continue;
    const gross = wb.find(x => x.month === r.month && x.line_type === 'gross');
    if (gross) { y.gross = Number(gross.amount); y.deductions = -Number(wb.find(x => x.month === r.month && x.line_type === 'expense')?.amount ?? 0); }
    y.net = r.owner - (r.lastTotal ?? 0);
    y.operator = (y.gross ?? 0) - (y.deductions ?? 0) - y.net;
    y.source = 'statement';
  }
}

/** JAN..DEC for one unit. NET INCOME is the payout before owner adjustments (as on the owner's own report). GROSS
 *  DEDUCTION is the operator's share less any guarantee top-up the operator paid, so each row adds up to the net and
 *  goes below 0 in a month topped up by more than the share, as finance's reports print it (A-11-06 Oct 2026: 941.99
 *  less 302.04 = 639.95). */
async function yearToDate(q: Query, unitId: string, ownerId: string, period: string, year: string): Promise<YearRow[]> {
  const stored = await q<any>(`
    SELECT substr(s.period_start, 1, 7) AS month, su.gross_income, su.deductions, su.operator_share, su.top_up, su.payout_before_adjustments, su.basis, su.fixed_rent
    FROM statement_units su JOIN owner_statements s ON s.id = su.statement_id
    WHERE su.unit_id = ? AND s.owner_id = ? AND s.period_start >= ? AND s.period_start <= ?`, unitId, ownerId, `${year}-01-01`, `${period}-01`);
  const workbook = await q<any>(`
    SELECT substr(s.period_start, 1, 7) AS month, SUM(l.amount) AS paid FROM statement_lines l JOIN owner_statements s ON s.id = l.statement_id
    WHERE s.source = 'owner_workbook' AND l.unit_id = ? AND s.period_start >= ? AND s.period_start < ? GROUP BY 1`, unitId, `${year}-01-01`, `${period}-01`);
  const storedOf = new Map(stored.map(r => [r.month, r])), paidOf = new Map(workbook.map(r => [r.month, Number(r.paid)]));
  const missing = MON.map((_, i) => `${year}-${String(i + 1).padStart(2, '0')}`).filter(m => m <= period && !storedOf.has(m));
  const live = new Map<string, ReturnType<typeof computeMonth>[number]>();
  if (missing.length) {
    const [settings, inputs] = await Promise.all([statementSettings(q), loadInputs(q, `${missing[0]}-01`, monthEndExclusive(missing[missing.length - 1]), { unitId })]);
    for (const m of missing) { const r = computeMonth(m, await withYearToDate(q, inputs, m, settings), settings, 'dated').find(x => x.unitId === unitId); if (r) live.set(m, r); }
  }
  return MON.map((label, i) => {
    const month = `${year}-${String(i + 1).padStart(2, '0')}`;
    if (month > period) return { month, label, gross: null, deductions: null, operator: null, net: null, source: 'none' as const };
    const st = storedOf.get(month);
    if (st) return st.basis === 'fixed_rent'
      ? { month, label, gross: Number(st.fixed_rent), deductions: 0, operator: 0, net: Number(st.payout_before_adjustments), source: 'statement' as const }
      : { month, label, gross: Number(st.gross_income), deductions: Number(st.deductions), operator: Number(st.operator_share) - Number(st.top_up ?? 0), net: Number(st.payout_before_adjustments), source: 'statement' as const };
    const lv = live.get(month);
    // A month the workbook paid but whose bookings were never imported (before March 2026) shows what was paid.
    if (paidOf.has(month) && (!lv || lv.nights === 0)) return { month, label, gross: null, deductions: null, operator: null, net: paidOf.get(month)!, source: 'workbook' as const };
    if (!lv || lv.terms.basis === 'none' || (lv.nights === 0 && lv.gross === 0 && lv.deductions === 0 && lv.payoutBeforeAdjustments === 0)) return { month, label, gross: null, deductions: null, operator: null, net: null, source: 'none' as const };
    return lv.terms.basis === 'fixed_rent'
      ? { month, label, gross: lv.fixedRent, deductions: 0, operator: 0, net: lv.payoutBeforeAdjustments, source: 'computed' as const }
      : { month, label, gross: lv.gross, deductions: lv.deductions, operator: lv.operatorShare - lv.topUp, net: lv.payoutBeforeAdjustments, source: 'computed' as const };
  });
}
