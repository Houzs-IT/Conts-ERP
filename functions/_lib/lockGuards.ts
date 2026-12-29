/** What the routes that write costs and owner adjustments ask about a locked month (owner statement close; plan
 *  docs/superpowers/plans/2026-11-11-owner-report-locks-part2a-deductions-o2.md): the notice a person sees when what
 *  they add goes to a later month, and the refusal when they would remove what a locked month holds. The wording is in
 *  stageLocks.ts. A new cost never lands in a locked month whatever writes it (the expenses trigger, migration 0303);
 *  these only say so. */
import { type Env, one, all } from './db';
import { monthLabel, rolledText, beforeContractText, editedText, refusedText, movedO2Text, openMonthAfter, incomeNoticeText, quietly, costStageOf, carriesLate, type CostStage } from './stageLocks';
import { closedMonthsFor, lockedMonthsFor, lateFromSetting } from './ownerLocks';
import { contractDaysFor, isUtility } from './expenses';
import { fromContract } from '../../src/lib/deductMonth';
import { stayMonths } from './airbnbConfirm';
import { UNIT_SQL, unitForMonth, type UnitRow } from './ownerStatement';
import { modelOf } from './revenueModel';

/** The unit as owner statements name it: building and unit number. */
export async function unitLabel(env: Env, unitId: string): Promise<string> {
  const r = await one<{ name: string }>(env, `SELECT p.name || ' ' || COALESCE(NULLIF(u.unit_code, ''), u.unit_number) AS name FROM units u JOIN properties p ON p.id = u.property_id WHERE u.id = ?`, unitId);
  return r?.name ?? 'this unit';
}

/** Whether a reservation in this state and on this channel counts in the owner statement's income (loadInputs). */
export const countsAsIncome = (state: string, channel: string): boolean =>
  ['confirmed', 'checked_in', 'checked_out'].includes(state) && !['maintenance_block', 'owner_stay'].includes(channel);

/** What someone changing a reservation's income is told when any of `months` has the unit's income locked (owner
 *  statement close part 2b): the month keeps its locked figures and the late update takes the difference to the next
 *  open month, named when one locked month is involved. Null when none is locked. */
async function incomeNoticeOf(env: Env, unitId: string, months: string[]): Promise<string | null> {
  if (!unitId || !months.length) return null;
  const locked = (await lockedMonthsFor(env, [unitId], 'income')).get(unitId);
  const hit = [...new Set(months)].filter(m => locked?.has(m)).sort();
  if (!hit.length) return null;
  let to: string | null = null;
  if (hit.length === 1) {
    const closed = (await closedMonthsFor(env, [unitId], hit[0], 'o2')).get(unitId) ?? new Set<string>();
    to = monthLabel(openMonthAfter(hit[0], closed));
  }
  const lateFrom = await lateFromSetting(env);
  return incomeNoticeText(await unitLabel(env, unitId), hit.map(monthLabel), to, hit.every(m => !carriesLate(m, lateFrom)));
}

/** The months a stay has nights in, from its stored dates. */
export const stayMonthsOf = (checkIn: string, checkOut: string): string[] => stayMonths(String(checkIn).slice(0, 10), String(checkOut).slice(0, 10));

/** The notice for money recorded against a reservation, added or removed: only a booking with no host payout takes its
 *  income from what is recorded (ownerStatement.ts stayIncomeParts), so only such a booking is told. */
async function paymentIncomeNoticeOf(env: Env, reservationId: string): Promise<string | null> {
  const r = await one<{ unit_id: string; state: string; channel: string; check_in: string; check_out: string; payout: number }>(env,
    'SELECT unit_id, state, channel, check_in, check_out, GREATEST(0, gross_booking_value - COALESCE(channel_fee, 0)) AS payout FROM reservations WHERE id = ?', reservationId);
  if (!r || !countsAsIncome(r.state, r.channel) || Number(r.payout) > 0) return null;
  return incomeNoticeOf(env, r.unit_id, stayMonthsOf(r.check_in, r.check_out));
}

/** The notices above, said after the change is saved: a failure gives no notice rather than an error (quietly). */
export const incomeNotice = (env: Env, unitId: string, months: string[]): Promise<string | null> => quietly(() => incomeNoticeOf(env, unitId, months), null);
export const paymentIncomeNotice = (env: Env, reservationId: string): Promise<string | null> => quietly(() => paymentIncomeNoticeOf(env, reservationId), null);

/** Whether `month`'s cost category (Cleaning, Utilities or Add. ded.: stageLocks.ts costStageOf) is locked for the unit. */
export async function costLocked(env: Env, unitId: string, month: string, stage: CostStage): Promise<boolean> {
  return !!(await one(env, `SELECT 1 AS x FROM owner_report_locks WHERE unit_id = ? AND stage = ? AND month = ?`, unitId, stage, month));
}

/** A cost just written whose deduction month is later than its own month: where it went, and why (a utility bill from
 *  before the unit's contract, its category is locked in its month, or its statement is final). Null when it stayed in
 *  its own month. */
export async function costNotice(env: Env, c: { unitId: string; incurredOn: string; deductMonth: string; category: string; description: string | null }): Promise<string | null> {
  const own = c.incurredOn.slice(0, 7);
  if (!c.deductMonth || c.deductMonth <= own) return null;
  const stage = costStageOf(c.category, c.description), label = await unitLabel(env, c.unitId);
  const from = isUtility(c.category) ? fromContract(own, (await contractDaysFor(env, [c.unitId])).get(c.unitId) ?? []) : own;
  if (from === c.deductMonth) return beforeContractText(label, monthLabel(from));
  const why = (await costLocked(env, c.unitId, from, stage)) ? 'locked' : 'final';
  return rolledText(label, monthLabel(from), monthLabel(c.deductMonth), why, stage);
}

/** A cost changed in a month whose category is locked: that month keeps it as locked and the late update posts the
 *  difference to the next open month. Null when it is not locked. */
export async function editNotice(env: Env, unitId: string, deductMonth: string, stage: CostStage): Promise<string | null> {
  return (await costLocked(env, unitId, deductMonth, stage)) ? editedText(await unitLabel(env, unitId), monthLabel(deductMonth), stage) : null;
}

/** What a person changing an owner's cost is told: for its category before the change and after it, a month that keeps
 *  its old figures because that category is locked there (a cost moved into a locked category goes on as a late change
 *  too). Null when neither is locked. */
export async function editNotices(env: Env, before: { unitId: string; deductMonth: string; stage: CostStage } | null,
  after: { unitId: string; deductMonth: string; stage: CostStage } | null): Promise<string | null> {
  const seen = new Set<string>(), out: string[] = [];
  for (const c of [before, after]) {
    if (!c || seen.has(`${c.unitId}|${c.deductMonth}|${c.stage}`)) continue;
    seen.add(`${c.unitId}|${c.deductMonth}|${c.stage}`);
    const n = await editNotice(env, c.unitId, c.deductMonth, c.stage);
    if (n) out.push(n);
  }
  return out.length ? out.join(' ') : null;
}

/** Why a cost cannot be removed: a Cleaning, Utilities or Add. ded. lock keeps it (spec goal 2: removing what a lock keeps
 *  is refused until that category is unlocked). Decided by what the lock froze, not by the cost's category now: a kept cost
 *  re-categorised into an open category is still refused, and one moved into a locked category, which no lock keeps,
 *  can go (its late change goes with it). */
export async function keptCostProblem(env: Env, costId: string): Promise<string | null> {
  const kept = await one<{ unit_id: string; month: string; stage: CostStage }>(env, `SELECT unit_id, month, stage FROM owner_report_locks
    WHERE stage IN ('cleaning', 'utilities', 'additional') AND frozen->'costs' @> jsonb_build_array(jsonb_build_object('id', ?::text))
    ORDER BY month LIMIT 1`, costId);
  return kept ? refusedText(kept.stage, await unitLabel(env, kept.unit_id), monthLabel(kept.month)) : null;
}

/** The owner lines (O2) a bill made: a bill the owner paid gives one back, days outside the contract or the owner's own
 *  part take one. `closed` = settled, on a statement that is not a draft, or kept by an O2 lock: the bill then stays. */
export const ownerLinesOf = async (env: Env, expenseId: string) => (await one<{ n: number; closed: number }>(env, `
  SELECT count(*)::int AS n, count(*) FILTER (WHERE a.state = 'settled' OR (s.id IS NOT NULL AND s.state <> 'provisional')
    OR EXISTS (SELECT 1 FROM owner_report_locks k WHERE k.stage = 'o2' AND k.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', a.id))))::int AS closed
  FROM owner_adjustments a LEFT JOIN owner_statements s ON s.id = a.statement_id WHERE a.expense_id = ?`, expenseId))!;

/* O2 (owner adjustments). A statement being built for a month whose O2 is locked takes only what the lock kept
   (ownerStatement.ts computeMonth); these keep the dates of that month still, so the history reads the same. */

/** The unit an owner adjustment counts on in `month`: its own, or (with none) the owner's first unit as the statement
 *  picks it: by building, then unit number, the first that is not a master lease. */
async function o2UnitFor(env: Env, ownerId: string, unitId: string | null, month: string): Promise<string | null> {
  if (unitId) return unitId;
  const units = (await all<UnitRow>(env, `${UNIT_SQL} WHERE u.owner_id = ? ORDER BY p.name, u.unit_number`, ownerId)).map(u => unitForMonth(u, month));
  return (units.find(u => modelOf(u) !== 'master_lease') ?? units[0])?.id ?? null;
}

const o2Locked = async (env: Env, unitId: string, month: string) =>
  !!(await one(env, `SELECT 1 AS x FROM owner_report_locks WHERE unit_id = ? AND stage = 'o2' AND month = ?`, unitId, month));

/** The date a new owner adjustment dated `date` gets: its own, or the first day of the next open month when its
 *  month's O2 is locked for the unit it counts on (with the notice that says so). */
export async function o2Date(env: Env, ownerId: string, unitId: string | null, date: string): Promise<{ occurredOn: string; notice: string | null }> {
  const month = date.slice(0, 7);
  const unit = await o2UnitFor(env, ownerId, unitId, month);
  if (!unit || !(await o2Locked(env, unit, month))) return { occurredOn: date, notice: null };
  const next = openMonthAfter(month, (await closedMonthsFor(env, [unit], month, 'o2')).get(unit) ?? new Set());
  return { occurredOn: `${next}-01`, notice: movedO2Text(await unitLabel(env, unit), monthLabel(month), monthLabel(next)) };
}

/** Why an owner adjustment cannot be held, settled or deleted: an O2 lock kept it, or it is dated in a month whose O2
 *  is locked for the unit it counts on (a held one being deleted changes no month, so only what a lock kept stops it). */
export async function o2LockProblem(env: Env, a: { id: string; owner_id: string; unit_id: string | null; occurred_on: string; state: string }, action: 'hold' | 'settle' | 'delete'): Promise<string | null> {
  const kept = await one<{ unit_id: string; month: string }>(env, `SELECT unit_id, month FROM owner_report_locks
    WHERE stage = 'o2' AND frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', ?::text)) LIMIT 1`, a.id);
  if (kept) return refusedText('o2', await unitLabel(env, kept.unit_id), monthLabel(kept.month));
  if (action === 'delete' && a.state === 'held') return null;
  const month = String(a.occurred_on).slice(0, 7);
  const unit = await o2UnitFor(env, a.owner_id, a.unit_id, month);
  return unit && (await o2Locked(env, unit, month)) ? refusedText('o2', await unitLabel(env, unit), monthLabel(month)) : null;
}

/** Why a held owner adjustment cannot be released into `month` (its O2 is locked for the unit it counts on), with the
 *  month it can go into instead; null when it can. */
export async function releaseProblem(env: Env, a: { owner_id: string; unit_id: string | null }, month: string): Promise<string | null> {
  const unit = await o2UnitFor(env, a.owner_id, a.unit_id, month);
  if (!unit || !(await o2Locked(env, unit, month))) return null;
  const next = openMonthAfter(month, (await closedMonthsFor(env, [unit], month, 'o2')).get(unit) ?? new Set());
  return `${refusedText('o2', await unitLabel(env, unit), monthLabel(month))} Release it into ${monthLabel(next)} instead.`;
}

/** releaseProblem for a held debt released as monthly parts (functions/api/owners/[id]/adjustments/[adjId].ts): the first
 *  of `months` that is final for the owner or has its O2 locked on the unit the debt counts on, or null. */
export async function releaseMonthsProblem(env: Env, a: { owner_id: string; unit_id: string | null }, months: string[]): Promise<string | null> {
  if (!months.length) return null;
  const unit = await o2UnitFor(env, a.owner_id, a.unit_id, months[0]);
  if (!unit) return null;
  const closed = (await closedMonthsFor(env, [unit], months[0], 'o2')).get(unit) ?? new Set<string>();
  const first = months.find(m => closed.has(m));
  if (!first) return null;
  const next = openMonthAfter(first, closed);
  return `${monthLabel(first)} is closed for ${await unitLabel(env, unit)}: its owner statement is final or its O2 is locked. Start from ${monthLabel(next)} or later.`;
}
