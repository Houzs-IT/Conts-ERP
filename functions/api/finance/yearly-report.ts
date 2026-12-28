import { type Env, all, json, fail, nowIso } from '../../_lib/db';
import { requireSession, hasColumn } from '../../_lib/auth';
import { todayMyt, MYT_DATE } from '../../_lib/ops';
import { loadInputs, computeMonthsWithYearToDate, computeMonth, statementSettings, hasActivity, letByMonth, type Query } from '../../_lib/ownerStatement';
import { contractTypes } from '../../_lib/contractTypes';
import { unitCode } from '../../_lib/ownerReport';
import { asTrading, isTraded, reportGroupOf, nonRentalUnits, tenantRent, secondListings } from '../../_lib/unitReport';
import { monthEndExclusive } from '../../_lib/revenue';
import { companyLateFor } from '../../_lib/ownerLocks';
import { taskCleanersReady } from '../../_lib/taskCleaners';
import { hasCleanPrices, priceBook, layoutKey } from '../../_lib/cleaningPrices';
import { CLEAN_KINDS_SQL } from '../../_lib/cleaning';
import type { YearlyRow } from '../../../src/lib/yearlyReport';
import { foldYearlyRows } from '../../../src/lib/listingFold';

const YEAR = /^\d{4}$/;
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'This report is available to finance and management.', 403);
  const thisYear = todayMyt().slice(0, 4);
  const year = new URL(request.url).searchParams.get('year') || thisYear;
  if (!YEAR.test(year) || Number(year) < 2020 || Number(year) > Number(thisYear)) return fail('VALIDATION', `Choose a year from 2020 to ${thisYear}.`, 422);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`);

  const q: Query = (sql, ...args) => all(env, sql, ...args);
  const settings = await statementSettings(q);
  const inputs = await loadInputs(q, `${year}-01-01`, monthEndExclusive(`${year}-12`));
  const [computed, types, nonRental, rentOf] = await Promise.all([
    computeMonthsWithYearToDate(q, inputs, months, settings), contractTypes(env), nonRentalUnits(env), tenantRent(env, months),
  ]);
  const tradedUnits = inputs.units.filter(u => months.some(month => (computed.get(month) ?? []).some(m => m.unitId === u.id && isTraded(m.terms.model))));
  const trading = new Map<string, ReturnType<typeof computeMonth>[number]>();
  if (tradedUnits.length) for (const month of months)
    for (const t of computeMonth(month, { ...inputs, units: tradedUnits.map(asTrading), adjustments: [] }, settings, 'dated')) trading.set(`${t.unitId}|${month}`, t);
  const late = await companyLateFor(env, null, months[0], months[months.length - 1]);
  const unitOf = new Map(inputs.units.map(u => [u.id, u]));
  const parentOf = await secondListings(env, inputs.units);

  const cost = new Map<string, number>();
  let unpricedCleans = 0;
  if (await hasCleanPrices(env)) {
    const team = (await taskCleanersReady(env)) ? 'EXISTS (SELECT 1 FROM task_cleaners tc WHERE tc.task_id = t.id AND tc.cleaner_id IS NOT NULL)' : 'FALSE';
    const layout = (await hasColumn(env, 'units', 'layout_type')) ? 'u.layout_type' : 'NULL::text';
    const jobs = await all<{ unit_id: string; kind: string; cleaner_pay: number | null; month: string; day_at: string; bedrooms: number | null; layout_type: string | null }>(env, `
      SELECT t.unit_id, t.kind, t.cleaner_pay, substr(${MYT_DATE('t.completed_at')}, 1, 7) AS month, COALESCE(t.scheduled_for, t.due_at, t.created_at) AS day_at,
             u.bedrooms, ${layout} AS layout_type
      FROM tasks t JOIN units u ON u.id = t.unit_id
      WHERE t.kind IN ${CLEAN_KINDS_SQL} AND t.state = 'resolved' AND t.completed_at IS NOT NULL AND (t.cleaner_id IS NOT NULL OR ${team})
        AND substr(${MYT_DATE('t.completed_at')}, 1, 4) = ?`, year);
    const price = await priceBook(env, [...new Set(jobs.map(j => j.unit_id))]);
    for (const j of jobs) {
      const pay = j.cleaner_pay ?? price(j.unit_id, j.kind, layoutKey(j.layout_type, j.bedrooms), j.day_at).internal;
      if (pay == null) { unpricedCleans++; continue; }
      cost.set(`${j.unit_id}|${j.month}`, (cost.get(`${j.unit_id}|${j.month}`) ?? 0) + Number(pay));
    }
  }

  type Listed = { id: string; code: string; building: string; number: string; owner: string; listings?: string[] };
  const entry = (u: (typeof inputs.units)[number]): Listed => ({ id: u.id, code: unitCode(u.property_name, u.unit_number), building: u.property_name, number: u.unit_number, owner: u.owner_name });
  const units = new Map<string, Listed>();
  const rows: YearlyRow[] = [];
  const used = new Set<string>();
  for (const month of months) {
    for (const m of computed.get(month) ?? []) {
      const lateHere = late.get(`${m.unitId}|${month}`)?.amount ?? 0;
      const f = isTraded(m.terms.model) ? trading.get(`${m.unitId}|${month}`) ?? m : m;
      const rentIn = rentOf(m.unitId, m.terms.model, month).amount;
      if (!hasActivity(f) && !rentIn && !m.adjustmentIds.length && !lateHere) continue;
      const u = unitOf.get(m.unitId)!;
      const { group, code } = reportGroupOf(types, u, m, month, nonRental);
      const none = group === 'NONE';
      const share = f.terms.basis === 'share' && !letByMonth(f.terms) && !none;
      const sum = (pick: (category: string) => boolean) => f.deductionGroups.filter(g => pick(g.category)).reduce((n, g) => n + g.amount, 0);
      units.set(m.unitId, entry(u));
      used.add(`${m.unitId}|${month}`);
      rows.push({
        unitId: m.unitId, month, group, contractCode: code, contract: share || none ? 'PS' : 'LT', revenue: f.gross + rentIn, cleaning: sum(c => c.startsWith('cleaning')),
        electricity: sum(c => c === 'electricity'), water: sum(c => c === 'water'), internet: sum(c => c === 'internet'), sewerage: sum(c => c === 'sewerage'),
        additional: sum(c => c === 'additional'), misc: sum(c => c === 'misc'), ownerPct: none ? 100 : share ? f.terms.ownerPct ?? 0 : 0,
        // A yearly guarantee is checked once a year, not month by month (as the Monthly view).
        // A long-term let's owner base is the rent its statement pays (by the tenancy's days, as locked), a managed unit's the
        // rent less the owner's costs and our fee; a master lease's, the fixed rent.
        ltGrr: none ? 0 : letByMonth(m.terms) ? m.payoutBeforeAdjustments : !share ? f.fixedRent : f.terms.model === 'management_guarantee' ? f.guarantee : 0,
        o2: m.adjustmentsTotal, nights: m.managed ? 0 : f.nights, days: m.managed ? 0 : f.days, cleanerCost: cost.get(`${m.unitId}|${month}`) ?? 0, late: lateHere,
      });
    }
  }
  const shown = foldYearlyRows(rows, parentOf);
  for (const [child, parent] of parentOf) {
    const second = units.get(child);
    if (!second) continue;
    if (!shown.some(r => r.unitId === child)) units.delete(child);
    const main = units.get(parent) ?? entry(unitOf.get(parent)!);
    units.set(parent, { ...main, listings: [main.code, second.code] });
  }
  let notInGrid = 0;
  for (const [k, v] of cost) if (!used.has(k)) notInGrid += v;
  return json({
    generatedAt: nowIso(), year, months, rows: shown, notInGrid, unpricedCleans,
    toDate: year === thisYear ? todayMyt().slice(0, 7) : null,
    units: [...units.values()].sort((a, b) => a.building.localeCompare(b.building) || a.number.localeCompare(b.number, 'en', { numeric: true })),
  });
};
