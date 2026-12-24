import { type Env, all, json, fail, nowIso } from '../../_lib/db';
import { requireSession } from '../../_lib/auth';
import { todayMyt } from '../../_lib/ops';
import { hasActivity } from '../../_lib/ownerStatement';
import { ownerReportMonth } from '../../_lib/ownerReportMonth';
import { lockMay } from '../../_lib/lockPowers';
import { can } from '../../_lib/access';
import { mayOwners } from '../../_lib/ownerLedger';
import { PLACEHOLDER_OWNER } from '../../_lib/hostplatformImport';
import {
  LOCK_FROM, finalWaiting, waitingText, lockMonthProblem,
} from '../../_lib/stageLocks';


/** Each owner's statement for the month on the report's Final column (owner statement close part 3, mockup screen 5):
 *  none yet, a draft, or final (by whom and when: the latest Make final in the history); what is still waiting before it
 *  can be made final (from October 2026); whether its payout is paid or being transferred (Unlock final follows that). */
export interface OwnerFinal {
  statementId: string | null; state: 'none' | 'draft' | 'final'; waiting: string | null;
  by: string | null; at: string | null; paid: boolean; transferring: boolean;
  /** Nothing in the month goes on the owner's statement (a master lease with no owner adjustment, or an owner still to be
   *  confirmed), so Generate makes none and there is nothing to make final (chew, 13 Nov 2026). */
  noStatement: boolean;
}

/** GET /api/portfolio/owner-report?month=2026-09 — the overall owner report (the owner workbook's overall report sheet): one row
 *  per unit with figures that month, worked out by the statement engine (ownerStatement.ts), so it agrees with the
 *  owner statements. Only the inputs are sent; every derived column comes from src/lib/ownerOverall.ts.
 *  Rows are grouped by the contract's income model (its staff code); a unit with no contract record is left out.
 *  A master lease (RTR) has no statement, so its row is the unit's trading worked out as a GRR unit's would be.
 *  Part 3: each row carries its owner, its contract's agent % (a share only) and the steps that list it and the ones locked;
 *  `owners` holds each owner's statement for the Final column, `may` whether this person may make or unlock final. */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const { session, response } = await requireSession(request, env);
  if (!session) return response!;
  if (!session.manage) return fail('FORBIDDEN', 'This report is available to finance and management.', 403);

  const month = new URL(request.url).searchParams.get('month') || todayMyt().slice(0, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail('VALIDATION', 'Month must look like 2026-09.', 422);

  const { shown, statements, ready, lockable, months, inputs, step, revenue } = await ownerReportMonth(env, month);
  const ids = JSON.stringify(statements.map(s => s.id));
  const [finals, payouts] = statements.length ? await Promise.all([
    all<{ entity_id: string; actor_label: string; occurred_at: string }>(env, `SELECT DISTINCT ON (entity_id) entity_id, actor_label, occurred_at FROM audit_log
      WHERE entity_table = 'owner_statements' AND action = 'statement.finalise' AND entity_id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
      ORDER BY entity_id, occurred_at DESC`, ids),
    all<{ statement_id: string; state: string }>(env, `SELECT DISTINCT ON (statement_id) statement_id, state FROM payouts
      WHERE state <> 'cancelled' AND statement_id IN (SELECT jsonb_array_elements_text(?::text::jsonb)) ORDER BY statement_id, created_at DESC, id DESC`, ids),
  ]) : [[], []];
  // The owners Generate makes a statement for: as generate.ts does, a unit with something in the month, its owner known.
  const unknownOwner = new Set(inputs.units.filter(u => u.owner_name.toLowerCase() === PLACEHOLDER_OWNER.toLowerCase()).map(u => u.owner_id));
  const withStatement = new Set(months.filter(m => hasActivity(m) && !unknownOwner.has(m.ownerId)).map(m => m.ownerId));
  const owners: Record<string, OwnerFinal> = {};
  for (const ownerId of new Set(shown.map(r => r.ownerId))) {
    const st = statements.find(s => s.owner_id === ownerId);
    const units = ready.get(ownerId) ?? [];
    const open = lockable ? finalWaiting(units) : [];
    const final = !!st && st.state !== 'provisional';
    const by = st && final ? finals.find(x => x.entity_id === st.id) : undefined;
    const pay = st ? payouts.find(p => p.statement_id === st.id) : undefined;
    owners[ownerId] = {
      statementId: st?.id ?? null, state: !st ? 'none' : final ? 'final' : 'draft',
      waiting: open.length ? waitingText(open, units.length) : null,
      by: by?.actor_label ?? null, at: by?.occurred_at ?? null,
      paid: st?.state === 'paid' || pay?.state === 'paid', transferring: pay?.state === 'processing',
      noStatement: !st && !withStatement.has(ownerId),
    };
  }
  return json({
    generatedAt: nowIso(), month, rows: shown, owners, lockFrom: LOCK_FROM,
    // Why the month cannot be locked (a month not yet ended, or before the locks start): the screen shows no locks then.
    lockProblem: lockMonthProblem(month, todayMyt()),
    // The Whole column row: per category how many of the units it lists are locked; and the month's Airbnb files.
    counts: step?.counts ?? null, airbnbFiles: revenue.files,
    may: { ...lockMay(session), makeFinal: can(session, 'makeFinal', 'edit'), unlockFinal: can(session, 'unlockFinal', 'edit'),
      // Make final generates the statement again first: POST /api/statements/generate is Finance edit work.
      generate: can(session, 'finance', 'edit'),
      // How the month's owners stand in the books, and which are paid (GET /api/statements/owner-ledger).
      books: mayOwners(session).see },
  });
};
