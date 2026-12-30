// Conts only: the reviewer's units and repairs as the app's review copy holds them, kept in this copy's own tables. The
// live engine reads the app's tables themselves; this copy is another database, so the app sends them before it asks
// about one (functions/_lib/reviewRows.ts), and is answered with the utility bills' payment requests as they stand here. Served by the copy's Worker only: the live engine has no such address.
import { verifyStaffAssertion } from "../conts/staff-identity";
import { getSql } from "../db/pg";

export const ROWS_PATH = "/api/review-rows";
const LISTS = ["properties", "owners", "units", "jobs"] as const;
type Rows = Record<(typeof LISTS)[number], object[]>;
type Settings = { HYPERDRIVE?: { connectionString: string } };

const refuse = (status: number, message: string) => Response.json({ error: message, message }, { status });
const isRows = (v: unknown): v is Rows => typeof v === "object" && v !== null && LISTS.every((k) => Array.isArray((v as Rows)[k]));

/** Only what a claim, a bill or the books ask about a unit or a repair. A row that is the same is not written again.
 *  Answers the utility bill requests, with what the live app reads of them (migrations-pg/0327). */
async function keep(url: string, rows: Rows): Promise<unknown[]> {
  const sql = getSql(url);
  const now = new Date().toISOString();
  const json = (k: keyof Rows) => JSON.stringify(rows[k]);
  try {
    await sql.begin(async (tx) => {
      // One at a time: two requests sent together must not each wait for a row the other holds.
      await tx`SELECT pg_advisory_xact_lock(hashtext('review-rows'))`;
      await tx`INSERT INTO pos.properties AS t (id, name, address_line, city, state, created_at, updated_at)
        SELECT r.id, r.name, r.address_line, r.city, r.state, ${now}, ${now}
        FROM jsonb_to_recordset(${json("properties")}::text::jsonb) AS r(id text, name text, address_line text, city text, state text)
        ON CONFLICT (id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at WHERE t.name IS DISTINCT FROM excluded.name`;
      await tx`INSERT INTO pos.owners AS t (id, display_name, legal_name, email, created_at, updated_at)
        SELECT r.id, r.display_name, r.legal_name, r.email, ${now}, ${now}
        FROM jsonb_to_recordset(${json("owners")}::text::jsonb) AS r(id text, display_name text, legal_name text, email text)
        ON CONFLICT (id) DO UPDATE SET display_name = excluded.display_name, legal_name = excluded.legal_name, updated_at = excluded.updated_at
        WHERE (t.display_name, t.legal_name) IS DISTINCT FROM (excluded.display_name, excluded.legal_name)`;
      // A number is held once in a building: one left by an earlier unit (deleted, or renumbered since) makes way.
      await tx`UPDATE pos.units u SET unit_number = u.unit_number || ' (was ' || u.id || ')'
        FROM jsonb_to_recordset(${json("units")}::text::jsonb) AS r(id text, property_id text, unit_number text)
        WHERE r.property_id = u.property_id AND r.unit_number = u.unit_number AND r.id <> u.id`;
      await tx`INSERT INTO pos.units AS t (id, property_id, owner_id, unit_number, unit_code, base_rate, parent_unit_id, created_at, updated_at)
        SELECT r.id, r.property_id, r.owner_id, r.unit_number, r.unit_code, r.base_rate, r.parent_unit_id, ${now}, ${now}
        FROM jsonb_to_recordset(${json("units")}::text::jsonb)
          AS r(id text, property_id text, owner_id text, unit_number text, unit_code text, base_rate int, parent_unit_id text)
        ON CONFLICT (id) DO UPDATE SET property_id = excluded.property_id, owner_id = excluded.owner_id, unit_number = excluded.unit_number,
          unit_code = excluded.unit_code, parent_unit_id = excluded.parent_unit_id, updated_at = excluded.updated_at
        WHERE (t.property_id, t.owner_id, t.unit_number, t.unit_code, t.parent_unit_id)
          IS DISTINCT FROM (excluded.property_id, excluded.owner_id, excluded.unit_number, excluded.unit_code, excluded.parent_unit_id)`;
      // Someone this copy has no account for is nobody here.
      await tx`INSERT INTO pos.maintenance_issues AS t (id, unit_id, property_id, title, state, charge_to, job_type, assignee_user_id,
          reported_at, ended_at, resolved_at, billing_date, quoted_amount, final_amount, created_at, updated_at)
        SELECT r.id, r.unit_id, r.property_id, r.title, r.state, r.charge_to, r.job_type, (SELECT id FROM pos.users WHERE id = r.assignee_user_id),
          r.reported_at, r.ended_at, r.resolved_at, r.billing_date, r.quoted_amount, r.final_amount, ${now}, ${now}
        FROM jsonb_to_recordset(${json("jobs")}::text::jsonb)
          AS r(id text, unit_id text, property_id text, title text, state text, charge_to text, job_type text, assignee_user_id text,
            reported_at text, ended_at text, resolved_at text, billing_date text, quoted_amount int, final_amount int)
        ON CONFLICT (id) DO UPDATE SET unit_id = excluded.unit_id, property_id = excluded.property_id, title = excluded.title, state = excluded.state,
          charge_to = excluded.charge_to, job_type = excluded.job_type, assignee_user_id = excluded.assignee_user_id, reported_at = excluded.reported_at,
          ended_at = excluded.ended_at, resolved_at = excluded.resolved_at, billing_date = excluded.billing_date,
          quoted_amount = excluded.quoted_amount, final_amount = excluded.final_amount, updated_at = excluded.updated_at
        WHERE (t.unit_id, t.property_id, t.title, t.state, t.charge_to, t.job_type, t.assignee_user_id, t.reported_at, t.ended_at, t.resolved_at,
            t.billing_date, t.quoted_amount, t.final_amount)
          IS DISTINCT FROM (excluded.unit_id, excluded.property_id, excluded.title, excluded.state, excluded.charge_to, excluded.job_type,
            excluded.assignee_user_id, excluded.reported_at, excluded.ended_at, excluded.resolved_at, excluded.billing_date,
            excluded.quoted_amount, excluded.final_amount)`;
    });
    return [...(await sql`SELECT id::text AS id, request_no AS "requestNo", status, amount_sen::float8 AS "amountSen", created_at AS "createdAt",
        reason, decided_by AS "decidedBy"
      FROM scm.payment_requests WHERE source_key LIKE 'utility:%' ORDER BY created_at DESC LIMIT 500`)];
  } finally {
    await sql.end({ timeout: 1 }).catch(() => undefined);
  }
}

/** POST /api/review-rows { properties, owners, units, jobs }, signed as every claim call is (x-conts-staff). */
export async function takeRows(request: Request, env: Settings, secret: string, save: (url: string, rows: Rows) => Promise<unknown[]> = keep): Promise<Response> {
  if (request.method !== "POST") return refuse(404, "This is not available in the demo copy.");
  if (!(await verifyStaffAssertion(secret, request.headers.get("x-conts-staff") ?? ""))) return refuse(401, "This call was not signed by the app.");
  const rows: unknown = await request.json().catch(() => null);
  if (!isRows(rows)) return refuse(422, "The units and repairs could not be read.");
  const requests = await save(env.HYPERDRIVE?.connectionString ?? "", rows);
  return Response.json({ ok: true, requests });
}
