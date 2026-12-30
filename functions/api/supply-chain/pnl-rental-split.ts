import { type Env, all, fail, json, one } from '../../_lib/db';
import { sessionState, type Session } from '../../_lib/auth';
import { accessFor, canManage } from '../../_lib/access';
import { scmEngineConfigured, verifyEngineStatement } from '../../_lib/scmEngine';
import { ownerReportMonth } from '../../_lib/ownerReportMonth';
import { unitGroups } from '../../_lib/unitReport';
import { PLACE_OF, rentalSplitOf, type OwnerItem, type RentalSplit, type UnitPlace } from '../../../src/lib/rentalSplit';

/**
 * POST /api/supply-chain/pnl-rental-split { statement, months: ['2026-10', '2026-11'], unitsOnly? }: the engine's Profit and
 * loss · Rental page (engine/backend/src/conts/pnl-rental-split.ts, pnl-rental-ledger.ts) asking, server to server, for each
 * month: each unit's contract type (`units`, by unit id), and, unless `unitsOnly`, the Unit report's figures by contract type
 * (src/lib/rentalSplit.ts), worked out exactly as the Unit report works them (functions/_lib/ownerReportMonth.ts). No cookie:
 * the engine's statement, signed with the single sign-on secret only the two servers hold, marked for this and at most a
 * minute old, is the credential, and it names the person asking. They must still be active here and may open the Unit report
 * (the same rule as GET /api/portfolio/owner-report), so the P&L shows no more than the Unit report would show them.
 */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_MONTHS = 12;
const LATE = 'stage-lock:';

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.SCM_ENGINE_SSO_SECRET;
  if (!scmEngineConfigured(env) || !secret) return fail('NOT_CONFIGURED', 'The supply chain engine is not set up on this environment.', 501);
  const body = await request.json<{ statement?: unknown; months?: unknown; unitsOnly?: unknown }>().catch(() => null);
  const asked = typeof body?.statement === 'string' ? await verifyEngineStatement(secret, body.statement, 'pnl-rental-split') : null;
  if (!asked) return fail('UNAUTHENTICATED', 'The request could not be verified.', 401);
  const months = Array.isArray(body?.months) ? [...new Set(body.months)] : [];
  if (!months.length || months.length > MAX_MONTHS || !months.every((m): m is string => typeof m === 'string' && MONTH.test(m))) {
    return fail('VALIDATION', `Give 1 to ${MAX_MONTHS} months, each like 2026-11.`, 422);
  }

  const found = await one<{ id: string }>(env, 'SELECT id FROM users WHERE lower(email) = ?', asked.email);
  const state = found ? (await sessionState(env, found.id)).user : null;
  if (!found || !state || !state.active) return fail('FORBIDDEN', 'This account is not active in Property OS.', 403);
  const session: Session = { userId: found.id, email: asked.email, role: state.role, side: state.side, departmentId: state.departmentId, positionId: state.positionId, kind: state.kind, fullName: state.fullName, iat: Date.now() };
  if (!canManage(state.role, await accessFor(env, session, '/api/portfolio/owner-report', 'GET'))) {
    return fail('FORBIDDEN', 'The Unit report is not open to this account, so its figures are not shown here.', 403);
  }

  const units = await unitPlaces(env, months);
  if (body?.unitsOnly === true) return json({ months: Object.fromEntries(months.map(m => [m, { units: units[m] }])) });
  const out: Record<string, RentalSplit & { units: Record<string, UnitPlace> }> = {};
  for (const m of months) out[m] = { ...(await monthSplit(env, m)), units: units[m]! };
  return json({ months: out });
};

/** Each unit's place on the page in each month, by month and unit id. */
async function unitPlaces(env: Env, months: string[]): Promise<Record<string, Record<string, UnitPlace>>> {
  const groups = await unitGroups(env, months);
  return Object.fromEntries(Object.entries(groups).map(([m, of]) => [m, Object.fromEntries(Object.entries(of).map(([id, g]) => [id, PLACE_OF[g]]))]));
}

async function monthSplit(env: Env, month: string): Promise<RentalSplit> {
  const { shown, months, figuresOf } = await ownerReportMonth(env, month);
  const costs = months.flatMap(m => figuresOf(m).stageCosts.additional.map(c => ({ id: c.id, unitId: m.unitId, amount: Number(c.amount) })));
  const o2: OwnerItem[] = months.flatMap(m => m.lines.flatMap(l => (l.type === 'adjustment' && l.adjustmentId
    ? [{ id: l.adjustmentId, unitId: m.unitId, amount: l.amount, description: l.description, reference: l.reference }] : [])));
  // Which of them came from a utility bill, and which locked month a late change is of: the unit may have been on
  // another kind of contract then.
  const [bills, locks] = await Promise.all([
    all<{ id: string }>(env, `SELECT id FROM owner_adjustments WHERE expense_id IS NOT NULL
      AND id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`, JSON.stringify(o2.map(a => a.id))),
    all<{ id: string; month: string }>(env, 'SELECT id, month FROM owner_report_locks WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))',
      JSON.stringify(o2.flatMap(a => (a.reference?.startsWith(LATE) ? [a.reference.slice(LATE.length)] : [])))),
  ]);
  const fromBill = new Set(bills.map(b => b.id)), lockedMonth = new Map(locks.map(l => [`${LATE}${l.id}`, l.month]));
  const then = locks.length ? await unitGroups(env, [...new Set(locks.map(l => l.month))]) : {};
  return rentalSplitOf(shown, o2.map(a => ({ ...a, fromBill: fromBill.has(a.id), lockedAs: then[lockedMonth.get(a.reference ?? '') ?? '']?.[a.unitId] })), costs);
}
