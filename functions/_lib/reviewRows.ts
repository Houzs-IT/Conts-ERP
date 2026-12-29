/** The reviewer's units and repairs, sent to the review copy of the engine (engine/backend/src/review/rows.ts). The live
 *  engine reads the app's own tables; the copy of the engine is a database of its own, so a unit the reviewer adds, or a
 *  repair picked up, reopened or added since it was built, would be unknown or out of date there. Only reached with
 *  env.REVIEW and the copy's engine set (claimsForward.ts), so it never sends a real row. */
import { type Env, one } from './db';
import { type Session } from './auth';
import { claimsAssertion } from './scmEngine';

const rowsOf = (table: string, columns: string) => `(SELECT coalesce(json_agg(x), '[]'::json) FROM (SELECT ${columns} FROM ${table} ORDER BY id) x)`;

/** Never throws: a copy that does not take the rows is still asked, and answers from what it holds. */
export async function sendReviewRows(env: Env, session: Session): Promise<void> {
  try {
    const row = await one<{ rows: string }>(env, `SELECT json_build_object(
      'properties', ${rowsOf('properties', 'id, name, address_line, city, state')},
      'owners', ${rowsOf('owners', 'id, display_name, legal_name, email')},
      'units', ${rowsOf('units', 'id, property_id, owner_id, unit_number, unit_code, base_rate, parent_unit_id')},
      'jobs', ${rowsOf('maintenance_issues', 'id, unit_id, property_id, title, state, charge_to, job_type, assignee_user_id, reported_at, ended_at, resolved_at, billing_date, quoted_amount, final_amount')}
    )::text AS rows`);
    const res = await fetch(`${env.SCM_ENGINE_API!.replace(/\/+$/, '')}/api/review-rows`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-conts-staff': await claimsAssertion(env, session) },
      body: row!.rows, signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) console.error(`Review rows were not taken (${res.status})`);
  } catch (e) {
    console.error('Review rows were not sent', e instanceof Error ? e.message : '');
  }
}
