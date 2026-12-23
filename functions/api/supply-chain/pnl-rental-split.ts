import { type Env, fail, json, one } from '../../_lib/db';
import { sessionState, type Session } from '../../_lib/auth';
import { accessFor, canManage } from '../../_lib/access';
import { scmEngineConfigured, verifyEngineStatement } from '../../_lib/scmEngine';
import { ownerReportMonth } from '../../_lib/ownerReportMonth';
import { rentalSplitOf, type RentalSplit } from '../../../src/lib/rentalSplit';

/**
 * POST /api/supply-chain/pnl-rental-split { statement, months: ['2026-10', '2026-11'] }: the engine's Profit and loss ·
 * Rental page (engine/backend/src/conts/pnl-rental-split.ts) asking, server to server, for the Unit report's totals by
 * contract type (src/lib/rentalSplit.ts), month by month (finance, 18 Dec 2026, the P&L design). No cookie: the engine's
 * statement, signed with the single sign-on secret only the two servers hold, marked for this and at most a minute old,
 * is the credential, and it names the person asking. They must still be active here and may open the Unit report
 * (the same rule as GET /api/portfolio/owner-report), so the P&L shows no more than the Unit report would show them.
 * Each month is worked out exactly as the Unit report works it (functions/_lib/ownerReportMonth.ts), and names its LT and
 * R2R units (ids only), so the engine can tell their tenants' rent in the ledger from listing management's.
 */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_MONTHS = 12;

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const secret = env.SCM_ENGINE_SSO_SECRET;
  if (!scmEngineConfigured(env) || !secret) return fail('NOT_CONFIGURED', 'The supply chain engine is not set up on this environment.', 501);
  const body = await request.json<{ statement?: unknown; months?: unknown }>().catch(() => null);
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

  const split: Record<string, RentalSplit> = {};
  for (const m of months) split[m] = rentalSplitOf((await ownerReportMonth(env, m)).shown);
  return json({ months: split });
};
