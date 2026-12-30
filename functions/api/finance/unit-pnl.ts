import { type Env, all, one, json, fail, nowIso } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { todayMyt } from '../../_lib/ops';
import { loadInputs, computeMonth, computeMonthsWithYearToDate, statementSettings, hasActivity, letByMonth, type Query, type UnitMonth } from '../../_lib/ownerStatement';
import { isTenancy } from '../../_lib/revenueModel';
import { monthEndExclusive } from '../../_lib/revenue';
import { companyLateFor } from '../../_lib/ownerLocks';
import { spreadGuestPaid, type Limits, type UnitMonthInput, type PnlContract } from '../../../src/lib/unitPnl';
import { foldPnlRows } from '../../../src/lib/listingFold';
import { asTrading, baseBelowZero, isTraded, nonRentalUnits, secondListings, tenantRent } from '../../_lib/unitReport';
import { OWN_STAY_RECORD_SQL } from '../../_lib/ownStay';

/** GET /api/finance/unit-pnl?from=YYYY-MM&to=YYYY-MM — the unit P&L report (plan
 *  docs/superpowers/plans/2026-10-28-unit-pnl.md). For each month, the owner statement engine's figures for every
 *  rental unit (as GET /api/portfolio/owner-report, so the two agree), plus what guests paid for the month's nights
 *  (reservations.gross_booking_value spread by night). A long-term let and a rent to rent are the company's trading
 *  against the owner's rent, as the Unit report reads them: their stays (and a rent to rent's rent from its tenant)
 *  are the income, every cost of the unit is the company's (chew, 21 Dec 2026: "照理，它的清洁费、水电费全部都是我们公司
 *  自己承担"), and the owner is paid the rent. A managed unit let by the month reads as its statement does: the tenant's
 *  rent (or our fee on a rent the owner collects) is the income, and what is left after the owner is our fee. Showrooms and warehouses are the company's own use and stay out (chew,
 *  22 Dec 2026). Only inputs are sent; every line, layer, check and gap is worked out by src/lib/unitPnl.ts. Up to 12
 *  months; default the six months before this one. */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const shift = (m: string, by: number) => { const n = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by; return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`; };
export const LIMITS_KEY = 'report.unitPnlLimits';

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'This report is available to finance and management.', 403);
  const url = new URL(request.url);
  const thisMonth = todayMyt().slice(0, 7);
  const to = url.searchParams.get('to') || shift(thisMonth, -1);
  const from = url.searchParams.get('from') || shift(to, -5);
  if (!MONTH.test(from) || !MONTH.test(to)) return fail('VALIDATION', 'Months must look like 2026-09.', 422);
  if (from > to) return fail('VALIDATION', 'The first month must come before the last.', 422);
  const list: string[] = [];
  for (let m = from; m <= to; m = shift(m, 1)) list.push(m);
  if (list.length > 12) return fail('VALIDATION', 'Choose up to 12 months.', 422);

  // The months shown and the three before them: the "own past" check compares each month with the three before it.
  const lookBack = [shift(from, -3), shift(from, -2), shift(from, -1)];
  const all6 = [...lookBack, ...list];
  const q: Query = (sql, ...args) => all(env, sql, ...args);
  const settings = await statementSettings(q);
  const inputs = await loadInputs(q, `${all6[0]}-01`, monthEndExclusive(to));
  const [computed, nonRental, rentOf] = await Promise.all([
    computeMonthsWithYearToDate(q, inputs, all6, settings), nonRentalUnits(env), tenantRent(env, all6),
  ]);
  // Long-term lets and rent to rent read as the company's trading, month by month, as the Unit report's Monthly and
  // Yearly views read them (functions/_lib/ownerReportMonth.ts, functions/api/finance/yearly-report.ts).
  const tradedUnits = inputs.units.filter(u => !nonRental.has(u.id) && all6.some(month => (computed.get(month) ?? []).some(m => m.unitId === u.id && isTraded(m.terms.model))));
  const trading = new Map<string, UnitMonth>();
  if (tradedUnits.length) for (const month of all6)
    for (const t of computeMonth(month, { ...inputs, units: tradedUnits.map(asTrading), adjustments: [] }, settings, 'dated')) trading.set(`${t.unitId}|${month}`, t);
  // The company's share of late changes to an earlier, locked month, by the month it counts in (part 2b, choice A).
  const late = await companyLateFor(env, null, all6[0], to);
  const unitOf = new Map(inputs.units.map(u => [u.id, u]));
  // A unit's second listing (A-47-12 (2)) is the same unit: its months go into its main listing's (src/lib/listingFold.ts).
  const parentOf = await secondListings(env, inputs.units);
  // What guests paid, by reservation: the same reservations the statement counts, grouped by unit.
  const stays = new Map<string, { id: string; check_in: string; check_out: string; gross_booking_value: number }[]>();
  for (const s of await all<{ id: string; unit_id: string; check_in: string; check_out: string; gross_booking_value: number }>(env, `
    SELECT id, unit_id, check_in, check_out, gross_booking_value FROM reservations
    WHERE state IN ('confirmed','checked_in','checked_out') AND channel NOT IN ('maintenance_block','owner_stay')
      AND check_in < ? AND check_out > ?`, monthEndExclusive(to), `${all6[0]}-01`)) stays.set(s.unit_id, [...(stays.get(s.unit_id) ?? []), s]);

  // Electricity bills kept for the records only, so a settled month with one is not reported as missing it.
  const recordOnly = new Map((await all<{ unit_id: string; month: string; amount: number }>(env, `
    SELECT unit_id, substr(incurred_on, 1, 7) AS month, sum(amount)::int AS amount FROM expenses
    WHERE record_only AND category = 'electricity' AND incurred_on >= ? AND incurred_on < ? GROUP BY 1, 2`, `${all6[0]}-01`, monthEndExclusive(to)))
    .map(x => [`${x.unit_id}|${x.month}`, Number(x.amount)]));

  // Costs of a unit the company bears itself (Paid by The Conts), by the month they count in: the owner's statement leaves
  // them out (chew, 21 Dec 2026: "如果是公司承担的，就不应该算入业主报告里面吧"), so they come off what the company keeps,
  // below the owner's portion. Not the record of the clean after the owner's own stay, which is no cost of the unit.
  const companyPaid = new Map((await all<{ unit_id: string; month: string; amount: number }>(env, `
    SELECT unit_id, COALESCE(deduct_month, substr(incurred_on, 1, 7)) AS month, sum(amount)::int AS amount FROM expenses e
    WHERE charge_to = 'the_conts' AND NOT record_only AND unit_id IS NOT NULL AND NOT ${OWN_STAY_RECORD_SQL('e')}
      AND COALESCE(deduct_month, substr(incurred_on, 1, 7)) >= ? AND COALESCE(deduct_month, substr(incurred_on, 1, 7)) <= ? GROUP BY 1, 2`, all6[0], to))
    .map(x => [`${x.unit_id}|${x.month}`, Number(x.amount)]));

  const units = new Map<string, { id: string; building: string; number: string; owner: string; contract: PnlContract; listings?: string[] }>();
  const rows: UnitMonthInput[] = [];
  const active = new Set<string>();
  let excluded = 0;
  for (const month of all6) {
    for (const m of computed.get(month) ?? []) {
      // A showroom or warehouse (units.purpose) is not let: the company uses it, so it has no P&L of its own.
      if (nonRental.has(m.unitId)) { if (month === to && hasActivity(m)) excluded++; continue; }
      // The figures the row is read from: a long-term let's or rent to rent's trading, else its statement.
      const f = isTraded(m.terms.model) ? trading.get(`${m.unitId}|${month}`) ?? m : m;
      const contract: PnlContract = m.terms.model === 'master_lease' ? 'RTR' : m.managed ? 'MANAGE' : isTenancy(m.terms.model) || m.terms.basis === 'fixed_rent' ? 'LT' : 'PS';
      // The rent from its tenants comes in as well as any stays, as on the Unit report: a rent to rent's by its contract
      // (owner, 19 Nov 2026), a long-term let's as the books received it (unitReport.ts tenantRent).
      const rentIn = rentOf(m.unitId, m.terms.model, month).amount;
      const lateHere = late.get(`${m.unitId}|${month}`)?.amount ?? 0;
      const paidHere = companyPaid.get(`${m.unitId}|${month}`) ?? 0;
      if (hasActivity(f) || rentIn || lateHere || paidHere) active.add(m.unitId);
      const u = unitOf.get(m.unitId)!;
      const sum = (pick: (c: string) => boolean) => f.deductionGroups.filter(g => pick(g.category)).reduce((n, g) => n + g.amount, 0);
      // The statement's own income for each reservation this month: it stands in where a reservation has no guest total.
      const stmt = new Map<string, number>();
      for (const l of f.lines) if (l.type === 'gross' && l.reservationId) stmt.set(l.reservationId, (stmt.get(l.reservationId) ?? 0) + l.amount);
      // A managed unit let by the month has its rent (or our fee on it) here, and no stays are counted on it.
      let guestPaid = m.managed ? f.gross : rentIn, guestPaidMissing = false;
      for (const s of m.managed ? [] : stays.get(m.unitId) ?? []) {
        const paid = Number(s.gross_booking_value) || 0;
        if (paid) guestPaid += spreadGuestPaid(String(s.check_in), String(s.check_out), paid, month);
        else if (stmt.get(s.id)) { guestPaid += stmt.get(s.id)!; guestPaidMissing = true; }
      }
      if (list.includes(month)) units.set(m.unitId, { id: m.unitId, building: u.property_name, number: u.unit_number, owner: u.owner_name, contract });
      rows.push({
        unitId: m.unitId, month, contract, guestPaid, guestPaidMissing, gross: f.gross + rentIn,
        cleaning: sum(c => c.startsWith('cleaning')), electricity: sum(c => c === 'electricity'), water: sum(c => c === 'water'),
        internet: sum(c => c === 'internet'), sewerage: sum(c => c === 'sewerage'), other: sum(c => c === 'additional'), misc: sum(c => c === 'misc'),
        ownerPct: contract === 'PS' ? m.terms.ownerPct ?? 0 : 0,
        // The owner's base, as the Overall unit report's: a long-term let's rent as its statement pays it (by the
        // tenancy's days, as locked), what a managed unit's statement pays of the tenant's rent, a fixed rent or rent to
        // rent's rent, a guarantee; a yearly guarantee is checked once a year, not month by month.
        ltGrr: letByMonth(m.terms) ? m.payoutBeforeAdjustments : contract !== 'PS' ? f.fixedRent : m.terms.model === 'management_guarantee' ? m.guarantee : 0,
        ...baseBelowZero(month, m),
        nights: m.managed ? 0 : f.nights, days: m.managed ? 0 : f.days, recordOnlyElectricity: recordOnly.get(`${m.unitId}|${month}`) ?? 0, late: lateHere, companyPaid: paidHere,
      });
    }
  }
  const folded = foldPnlRows(rows, parentOf);
  for (const [child, parent] of parentOf) {
    const second = units.get(child);
    const apart = folded.some(r => r.unitId === child);
    if (active.has(child)) { active.add(parent); if (!apart) active.delete(child); }
    if (!second) continue;
    if (!apart) units.delete(child);
    const u = unitOf.get(parent)!;
    const main = units.get(parent) ?? { id: parent, building: u.property_name, number: u.unit_number, owner: u.owner_name, contract: second.contract };
    units.set(parent, { ...main, listings: [main.number, second.number] });
  }
  // A unit is listed when it had anything in the range (its empty months then show as gaps); one idle throughout is not.
  const shownUnits = new Set([...active].filter(id => units.has(id)));
  const inRange = (r: UnitMonthInput) => shownUnits.has(r.unitId);
  const saved = await one<{ value: string }>(env, 'SELECT value FROM settings WHERE key = ?', LIMITS_KEY);
  let limits: Limits = { lines: {} };
  try {
    const v = saved?.value ? JSON.parse(saved.value) : null;
    if (v && typeof v === 'object') limits = { lines: v.lines && typeof v.lines === 'object' ? v.lines : {}, ...(typeof v.marginMin === 'number' ? { marginMin: v.marginMin } : {}) };
  } catch { /* a bad value reads as no limits */ }
  return json({
    generatedAt: nowIso(), months: list, units: [...units.values()].filter(u => shownUnits.has(u.id)).sort((a, b) => a.building.localeCompare(b.building) || a.number.localeCompare(b.number, 'en', { numeric: true })),
    rows: folded.filter(r => inRange(r) && list.includes(r.month)), lookBack: folded.filter(r => inRange(r) && !list.includes(r.month)), limits, excluded, toDate: list.includes(thisMonth) ? thisMonth : null,
  });
};
