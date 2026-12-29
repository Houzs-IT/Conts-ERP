import { type Env, one, json, fail, nowIso } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { todayMyt } from '../../_lib/ops';
import { LOCKED_SQL, contractDaysFor } from '../../_lib/expenses';
import { lateFromSetting } from '../../_lib/ownerLocks';
import { months } from '../../../src/lib/utilityGrid';
import { waitsForContract } from '../../../src/lib/deductMonth';

/** GET /api/expenses/utility-listing?from=YYYY-MM&to=YYYY-MM[&building=<propertyId>][&unit=<unitId>][&by=request]
 *  Each bill carries its payment request (number, engine status, the MYT month it was made) and each unit its purpose
 *  (rental, showroom, warehouse). by=request (chew, 5 Nov 2026; SOP 3.10) picks the bills whose payment request was
 *  made in the range instead, whatever month they are for.
 *  The utility listing (plan docs/superpowers/plans/2026-10-28-utility-listing.md): every unit, its electricity, water,
 *  internet and Indah Water bills whose bill month is in the range, each with whether its deduction month's owner
 *  statement is final, and the nights booked per unit and month (the stays the owner statement counts). Read only.
 *  A bill is on an owner report (`reported`; chew, 1 Dec 2026: "还没算在owner report就黄色background，要算在11月owner
 *  report") when its deduction month's statement is final, or that month was paid outside the system (before settings
 *  report.lateFrom: October 2026 and earlier were paid from the owner workbook). Any other owner bill is still to be
 *  charged, on its deduction month's report.
 *  Default range: the twelve months ending this month; at most 24 months. Bills and nights of the three months before
 *  the range come too (`months` does not list them): the unusual-bill check compares a month with the three before it. */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
const shift = (m: string, by: number) => {
  const t = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + by;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
};

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'Utility bills are seen by finance and management.', 403);
  const url = new URL(request.url);
  const to = url.searchParams.get('to') || todayMyt().slice(0, 7);
  const from = url.searchParams.get('from') || shift(to, -11);
  if (!MONTH.test(from) || !MONTH.test(to)) return fail('VALIDATION', 'Months must look like 2026-09.', 422);
  if (from > to) return fail('VALIDATION', 'The first month must come before the last.', 422);
  const list = months(from, to);
  if (list.length > 24) return fail('VALIDATION', 'Choose up to 24 months.', 422);
  const building = url.searchParams.get('building'), unit = url.searchParams.get('unit');
  const byRequest = url.searchParams.get('by') === 'request';
  const scope = `${building ? 'AND u.property_id = $5' : ''} ${unit ? `AND u.id = $${building ? 6 : 5}` : ''}`;
  const lookBack = shift(from, -3);
  const start = `${lookBack}-01`, endEx = `${shift(to, 1)}-01`;
  const lateFrom = await lateFromSetting(env);

  // Units: every whole unit, and any other unit (a room of a split flat) that has a utility bill in the range.
  const row = await one<{ units: any[] | null; bills: any[] | null; nights: any[] | null }>(env, `
    WITH b AS (
      SELECT e.id, e.unit_id, e.category, e.incurred_on, e.deduct_month, e.amount, e.charge_to, e.record_only, e.rolled, coalesce(e.owner_paid, false) AS owner_paid,
             e.description, left(e.period_from::text, 10) AS period_from, left(e.period_to::text, 10) AS period_to, sc.id IS NOT NULL AS scanned,
             e.receipt_document_id, e.reference, ${LOCKED_SQL} AS final,
             (${LOCKED_SQL} OR coalesce(e.deduct_month < nullif($4::text, ''), false)) AS reported,
             e.payment_request_id, e.payment_request_no, r.status AS request_status, r.reason AS request_reason, r.decided_by AS request_decided_by,
             to_char(r.created_at AT TIME ZONE 'Asia/Kuala_Lumpur', 'YYYY-MM') AS request_month,
             e.split_of, (SELECT count(*)::int FROM expenses x WHERE x.split_of = e.id) AS parts,
             -- A bill split across units (chew, 25 Nov 2026): its request pays every part no owner paid; its own whole is its own part.
             CASE WHEN EXISTS (SELECT 1 FROM expenses x WHERE x.split_of = e.id)
               THEN (SELECT coalesce(sum(CASE WHEN coalesce(x.record_only, false) THEN x.amount ELSE x.amount + coalesce((SELECT -sum(o.amount) FROM owner_adjustments o WHERE o.expense_id = x.id AND o.kind = 'charge'), 0) END), 0)
                     FROM expenses x WHERE (x.id = e.id OR x.split_of = e.id) AND NOT coalesce(x.owner_paid, false))
               ELSE coalesce(sc.bill_sen, e.amount) END AS request_sen,
             CASE WHEN e.split_of IS NOT NULL OR EXISTS (SELECT 1 FROM expenses x WHERE x.split_of = e.id)
               THEN (CASE WHEN coalesce(e.record_only, false) THEN e.amount ELSE e.amount + coalesce((SELECT -sum(o.amount) FROM owner_adjustments o WHERE o.expense_id = e.id AND o.kind = 'charge'), 0) END)
               ELSE coalesce(sc.bill_sen, e.amount + coalesce((SELECT -sum(o.amount) FROM owner_adjustments o WHERE o.expense_id = e.id AND o.kind = 'charge'), 0)) END AS whole_sen
      FROM expenses e JOIN units u ON u.id = e.unit_id
      LEFT JOIN utility_payment_requests() r ON r.id = e.payment_request_id -- migration 0220: pos_app cannot read scm.payment_requests directly (RLS)
      LEFT JOIN utility_bill_scans sc ON sc.expense_id = e.id
      WHERE e.category IN ('electricity','water','internet','sewerage') ${byRequest
        ? `AND r.created_at >= ($1::date::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur') AND r.created_at < ($2::date::timestamp AT TIME ZONE 'Asia/Kuala_Lumpur')`
        : 'AND e.incurred_on >= $1 AND e.incurred_on < $2'} ${scope}),
    su AS (
      SELECT u.id, u.property_id, p.name AS property, COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS unit_number, o.display_name AS owner, coalesce(u.purpose, 'rental') AS purpose
      FROM units u JOIN properties p ON p.id = u.property_id LEFT JOIN owners o ON o.id = u.owner_id
      WHERE (u.parent_unit_id IS NULL OR u.id IN (SELECT unit_id FROM b)) ${scope}),
    m AS (SELECT x AS month, (x || '-01')::date AS s, ((x || '-01')::date + interval '1 month')::date AS e FROM jsonb_array_elements_text($3::text::jsonb) x),
    n AS (
      SELECT r.unit_id, m.month, sum(least(r.check_out::date, m.e) - greatest(r.check_in::date, m.s))::int AS nights
      FROM reservations r JOIN m ON r.check_in::date < m.e AND r.check_out::date > m.s
      WHERE r.state IN ('confirmed','checked_in','checked_out') AND r.channel NOT IN ('maintenance_block','owner_stay')
        AND r.unit_id IN (SELECT id FROM su)
      GROUP BY r.unit_id, m.month)
    SELECT
      (SELECT json_agg(su ORDER BY su.property, su.unit_number) FROM su) AS units,
      (SELECT json_agg(b ORDER BY b.incurred_on, b.id) FROM b WHERE b.unit_id IN (SELECT id FROM su)) AS bills,
      (SELECT json_agg(n) FROM n) AS nights`,
    start, endEx, JSON.stringify(months(lookBack, to)), lateFrom ?? '', ...(building ? [building] : []), ...(unit ? [unit] : []));

  // Which bills deducted after their own month only wait for their unit's contract to start: those are no late bills.
  const contracts = await contractDaysFor(env, (row?.bills ?? []).filter(b => b.rolled).map(b => b.unit_id));
  const nights: Record<string, Record<string, number>> = {};
  for (const x of row?.nights ?? []) (nights[x.unit_id] ??= {})[x.month] = Number(x.nights);
  return json({
    generatedAt: nowIso(), from, to, months: list,
    units: (row?.units ?? []).map(u => ({ id: u.id, buildingId: u.property_id, building: u.property, number: u.unit_number, owner: u.owner ?? null, purpose: u.purpose })),
    bills: (row?.bills ?? []).map(b => ({
      id: b.id, unitId: b.unit_id, kind: b.category, billMonth: String(b.incurred_on).slice(0, 7), deductMonth: b.deduct_month,
      amount: Number(b.amount), chargeTo: b.charge_to, recordOnly: !!b.record_only, final: !!b.final, reported: !!b.reported, ownerPaid: !!b.owner_paid,
      // The whole printed bill: the shared part plus the owner's own part (typed, or the days outside the contract).
      whole: Number(b.whole_sen),
      // The printed period and the bill's note ("22 of 30 days in the contract"), to check a scanned bill's split.
      description: b.description ?? null, periodFrom: b.period_from ?? null, periodTo: b.period_to ?? null, scanned: !!b.scanned,
      // Split across units: the bill it was split from (on a part), or how many parts it has (on the bill).
      splitOf: b.split_of ?? null, parts: Number(b.parts ?? 0),
      receiptId: b.receipt_document_id ?? null, reference: b.reference ?? null, rolled: !!b.rolled,
      waits: !!b.rolled && waitsForContract(String(b.incurred_on).slice(0, 7), b.deduct_month, contracts.get(b.unit_id) ?? []),
      request: b.payment_request_id && b.request_status
        ? { id: b.payment_request_id, no: b.payment_request_no ?? null, status: b.request_status, month: b.request_month, amount: Number(b.request_sen),
            // Why finance sent it back, and who (migration 0327), so its bills can be fixed and the request sent again.
            reason: b.request_reason ?? null, decidedBy: b.request_decided_by ?? null }
        : null,
    })),
    nights,
  });
};
