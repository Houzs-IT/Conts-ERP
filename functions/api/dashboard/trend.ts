import { type Env, json, fail, mytToday } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { can } from '../../_lib/access';
import { monthsBack } from '../../_lib/ops';
import { stayMonths, activeMetrics, dashboardUnits, liveWindows, groupBy, monthEndExclusive } from '../../_lib/revenue';
import { ownerMonths } from '../../_lib/ownerEstimate';
import { scopeCached } from '../../_lib/scopeCache';

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;

  const range = new URL(request.url).searchParams.get('range') ?? '12m';
  if (!['3m', '12m', 'ytd', 'next'].includes(range)) return fail('VALIDATION', 'Range must be 3m, 12m, ytd or next.', 422);

  const finance = session.manage || can(session, 'finance', 'view');
  const scope = `dashboard/trend|${range}|${mytToday()}|${finance ? 'money' : 'occupancy'}`;
  return json(await scopeCached(env, request, scope, () => trend(env, range, finance), { waitUntil }));
};

async function trend(env: Env, range: string, finance: boolean) {
  const today = mytToday();
  const current = today.slice(0, 7);
  const count = range === '3m' ? 3 : range === '12m' ? 12 : Number(today.slice(5, 7));
  const ahead = (n: number) => { const [y, m] = today.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 10); };
  const periods = range === 'next' ? monthsBack(ahead(5), 6) : monthsBack(today, count);

  const [allRows, counted, live, ownerByMonth] = await Promise.all([
    stayMonths(env, `${periods[0]}-01`, monthEndExclusive(periods[periods.length - 1])),
    dashboardUnits(env), liveWindows(env, today),
    finance && range !== 'next' ? ownerMonths(env, periods) : Promise.resolve(new Map<string, never>()),
  ]);
  const rows = counted ? allRows.filter(r => counted.has(r.unit_id)) : allRows;
  const byPeriod = groupBy(rows, r => r.month);

  const points = periods.map(p => {
    const a = activeMetrics(byPeriod.get(p) ?? [], `${p}-01`, monthEndExclusive(p), live, counted);
    return { period: p, revenue: finance ? a.gross : 0, occupancy: a.occupancy, activeUnits: a.activeUnits, perUnit: finance ? a.perUnit : 0,
      isCurrent: p === current, isFuture: p > current };
  });

  const owners = [...ownerByMonth.values()];
  const ownerSum = (k: 'income' | 'ownerCosts' | 'operatorShare' | 'netPayout') => Math.round(owners.reduce((n, m) => n + m[k], 0));

  const sum = (k: 'gross' | 'collected') => Math.round(rows.reduce((n, r) => n + r[k], 0));
  const complete = points.filter(p => !p.isCurrent && !p.isFuture);
  const lastP = complete[complete.length - 1], prevP = complete[complete.length - 2];
  const last = lastP?.revenue ?? 0, prev = prevP?.revenue ?? 0;
  const pct = prev > 0 ? Number((((last - prev) / prev) * 100).toFixed(1)) : 0;

  return {
    generatedAt: new Date().toISOString(),
    currency: 'MYR',
    points,
    totals: finance
      ? { grossBookingValue: sum('gross'), collectedRevenue: sum('collected'), statementIncome: ownerSum('income'), ownerCosts: ownerSum('ownerCosts'),
          managementFees: ownerSum('operatorShare'), netOwnerPayout: ownerSum('netPayout'), estimate: true }
      : { grossBookingValue: 0, collectedRevenue: 0, statementIncome: 0, ownerCosts: 0, managementFees: 0, netOwnerPayout: 0, estimate: false },
    delta: {
      value: Math.abs(pct), direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat', tone: pct > 0 ? 'success' : 'neutral',
      ...(lastP && prevP ? { period: lastP.period, against: prevP.period } : {}),
    },
  };
}
