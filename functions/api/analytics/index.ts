import { type Env, all, json, fail } from '../../_lib/db';
import { rentalOnly } from '../../_lib/unitPurpose';
import { requireSession } from '../../_lib/auth';
import { monthsBack, todayMyt } from '../../_lib/ops';
import { ownerMonths, ownerRangeTotals } from '../../_lib/ownerEstimate';
import { scopeCached } from '../../_lib/scopeCache';
import { stayMonths, metrics, activeMetrics, dashboardUnits, liveWindows, groupBy, monthEndExclusive } from '../../_lib/revenue';

const RANGES = ['3m', '12m', 'ytd'];

type Delta = { value: number; unit: 'percent' | 'points'; direction: 'up' | 'down' | 'flat'; tone: 'success' | 'warning' | 'neutral'; note?: string };
const NO_EARLIER = 'no figures for the earlier window to compare with';
const pctDelta = (now: number, before: number): Delta => {
  if (before <= 0) return { value: 0, unit: 'percent', direction: 'flat', tone: 'neutral', note: NO_EARLIER };
  const v = Number((((now - before) / before) * 100).toFixed(1));
  return { value: Math.abs(v), unit: 'percent', direction: v > 0 ? 'up' : v < 0 ? 'down' : 'flat', tone: v > 0 ? 'success' : v < 0 ? 'warning' : 'neutral' };
};
const pointDelta = (now: number, before: number): Delta => {
  const v = Number((now - before).toFixed(1));
  return { value: Math.abs(v), unit: 'points', direction: v > 0 ? 'up' : v < 0 ? 'down' : 'flat', tone: v > 0 ? 'success' : v < 0 ? 'warning' : 'neutral' };
};

/** GET /api/analytics?range=3m|12m|ytd
 *  Definitions in functions/_lib/revenue.ts: Reservation Income (a reservation's host payout, not what the guest paid)
 *  and nights split by night into each month, over the Dashboard's units so the two screens give one figure; occupancy, ADR and RevPAR
 *  by `activeMetrics`, the Dashboard's rule (owner, 26 Dec 2026): booked nights over the days each rental unit was live,
 *  rent to rent left out. Maintenance blocks, owner stays and cancellations are excluded. Operator share and the owners'
 *  payout are the statement engine's, as on the Dashboard (ownerRangeTotals), not a sum of stored statements. Worked out
 *  at most once a minute per range (functions/_lib/scopeCache.ts): it runs the statement engine over every month. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Analytics are visible to finance and management roles.', 403);

  const range = new URL(request.url).searchParams.get('range') ?? '12m';
  if (!RANGES.includes(range)) return fail('VALIDATION', 'Range must be 3m, 12m or ytd.', 422);
  return json(await scopeCached(env, request, `analytics|${range}|${todayMyt()}`, () => analytics(env, range), { waitUntil }));
};

async function analytics(env: Env, range: string) {
  const today = todayMyt();
  const count = range === '3m' ? 3 : range === '12m' ? 12 : Number(today.slice(5, 7));
  const periods = monthsBack(today, count);
  // The window we compare against: the same number of months straight before, or for year-to-date the same months last year.
  const before = range === 'ytd' ? periods.map(p => `${Number(p.slice(0, 4)) - 1}${p.slice(4)}`) : monthsBack(`${periods[0]}-01`, count + 1).slice(0, count);

  // functions/_lib/revenue.ts: gross value and nights split by night into the months they fall in.
  const from = `${[periods[0], before[0]].sort()[0]}-01`, to = monthEndExclusive(periods[periods.length - 1]);
  const [allRows, counted, live, ownerByMonth, listedCount] = await Promise.all([
    stayMonths(env, from, to), dashboardUnits(env), liveWindows(env, today), ownerMonths(env, periods),
    all<{ n: number }>(env, `SELECT COUNT(*)::int AS n FROM units WHERE is_listed = 1${await rentalOnly(env, 'units')}`),
  ]);
  const listed = Number(listedCount[0]?.n ?? 0);
  // Money and nights are the Dashboard's: rental units, rent to rent left out (its income is the tenant's rent). What
  // the other units' reservations brought in is reported beside the total, never folded into it.
  const rows = counted ? allRows.filter(r => counted.has(r.unit_id)) : allRows;
  const inList = (list: string[]) => { const set = new Set(list); return rows.filter(r => set.has(r.month)); };
  const by = groupBy(rows, r => r.month);

  // Each window is a run of whole months, so its live unit-days are the sum of its months' and the headline agrees
  // with the bars under it.
  const summarise = (list: string[]) => {
    const rs = inList(list);
    const occ = activeMetrics(rs, `${list[0]}-01`, monthEndExclusive(list[list.length - 1]), live, counted);
    return { revenue: occ.gross, nights: occ.nights, occupancy: occ.occupancy, adr: occ.adr, revpar: occ.revpar, liveDays: occ.liveDays };
  };

  const points = periods.map(p => {
    const occ = activeMetrics(by.get(p) ?? [], `${p}-01`, monthEndExclusive(p), live, counted);
    return { period: p, revenue: occ.gross, isCurrent: p === today.slice(0, 7), occupancy: occ.occupancy, adr: occ.adr, revpar: occ.revpar, activeUnits: occ.activeUnits };
  });

  const now = summarise(periods), prev = summarise(before);
  const prevEmpty = prev.nights === 0 && prev.revenue === 0;
  const window = inList(periods);

  const windowFrom = `${periods[0]}-01`;
  const unitRows = await all<any>(env, `
    SELECT u.id, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, u.property_id, p.name AS property_name,
           (SELECT ROUND(AVG(v.rating)::numeric, 2) FROM reviews v WHERE v.unit_id = u.id) AS rating
    FROM units u JOIN properties p ON p.id = u.property_id WHERE u.is_listed = 1${await rentalOnly(env)}`);
  const inWindow = new Set(periods);
  const allWindow = allRows.filter(r => inWindow.has(r.month));
  const byUnit = groupBy(allWindow, r => r.unit_id);
  const byChannel = groupBy(window, r => r.channel);
  const channels = [...byChannel.entries()].map(([channel, rs]) => ({ channel, revenue: metrics(rs, 0).gross })).sort((a, b) => b.revenue - a.revenue);
  const channelTotal = channels.reduce((n, c) => n + c.revenue, 0);

  return {
    generatedAt: new Date().toISOString(), currency: 'MYR', range, points,
    deltas: {
      revenue: pctDelta(now.revenue, prev.revenue),
      occupancy: prevEmpty ? { ...pointDelta(0, 0), note: NO_EARLIER } : pointDelta(now.occupancy, prev.occupancy),
      adr: pctDelta(now.adr, prev.adr),
      revpar: pctDelta(now.revpar, prev.revpar),
    },
    // The whole window, so the headline matches what the range buttons say.
    summary: {
      revenue: now.revenue, occupancy: now.occupancy,
      adr: now.adr, revpar: now.revpar, nights: now.nights, listedUnits: listed, liveDays: now.liveDays,
    },
    totals: {
      grossBookingValue: metrics(window, 0).gross, otherUnitsIncome: metrics(allWindow, 0).gross - metrics(window, 0).gross,
      collectedRevenue: metrics(window, 0).collected, ...ownerRangeTotals(ownerByMonth),
    },
    units: unitRows.map(u => {
      // A unit is measured over the days it was live in the window, by the same rule as the headline.
      const m = activeMetrics(byUnit.get(u.id) ?? [], windowFrom, to, live, new Set([u.id]));
      return {
        unitId: u.id, unitNumber: u.unit_number, propertyName: u.property_name, buildingId: u.property_id, nights: m.nights,
        occupancy: m.occupancy, adr: m.adr, revpar: m.revpar, revenue: m.gross,
        rating: u.rating === null ? null : Number(u.rating),
      };
    }),
    channelMix: channels.map(c => ({ channel: c.channel, revenue: c.revenue, share: channelTotal ? Number(((Number(c.revenue) / channelTotal) * 100).toFixed(1)) : 0 })),
  };
}
