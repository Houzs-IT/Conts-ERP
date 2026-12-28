import { type Env, json, fail, mytToday } from '../../_lib/db';
import { stayMonths, metrics, activeMetrics, dashboardUnits, liveWindows, monthEndExclusive, toDate } from '../../_lib/revenue';
import { requireSession } from '../../_lib/auth';
import { can } from '../../_lib/access';
import { ownerMonths } from '../../_lib/ownerEstimate';
import { scopeCached } from '../../_lib/scopeCache';

export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;

  const url = new URL(request.url);
  const period = url.searchParams.get('period') ?? mytToday().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return fail('VALIDATION', 'Period must look like 2026-08.', 422);
  const money = session.manage || can(session, 'finance', 'view');
  const scope = `dashboard/kpis|${period}|${mytToday()}|${money ? 'money' : 'occupancy'}`;
  return json(await scopeCached(env, request, scope, () => kpis(env, period, money), { waitUntil }));
};

async function kpis(env: Env, period: string, money: boolean) {

  const { toExclusive } = toDate(`${period}-01`, monthEndExclusive(period), mytToday());
  const [allRows, counted, live, ownerByMonth] = await Promise.all([
    stayMonths(env, `${period}-01`, toExclusive),
    dashboardUnits(env), liveWindows(env, mytToday()),
    money ? ownerMonths(env, [period]) : Promise.resolve(undefined),
  ]);
  const rows = counted ? allRows.filter(r => counted.has(r.unit_id)) : allRows;
  const active = activeMetrics(rows, `${period}-01`, toExclusive, live, counted);
  const listed = metrics(rows, active.liveDays);
  const everything = metrics(rows, 0);
  const owners = ownerByMonth?.get(period);

  const kpis = [
    { key: 'occupancy', value: listed.occupancy.toFixed(1), unit: 'percent' },
    ...(money ? [
      { key: 'accommodation_revenue', value: everything.gross, currency: 'MYR' },
      { key: 'income_per_unit', value: active.perUnit, currency: 'MYR', units: active.activeUnits },
      { key: 'adr', value: listed.adr, currency: 'MYR' },
      { key: 'revpar', value: listed.revpar, currency: 'MYR' },
      { key: 'net_owner_payout', value: owners?.netPayout ?? 0, currency: 'MYR', estimate: true, statementIncome: owners?.income ?? 0, statementOperatorShare: owners?.operatorShare ?? 0 },
    ] : []),
  ];

  return { generatedAt: new Date().toISOString(), period, kpis };
}
