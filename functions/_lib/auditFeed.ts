import { type Env, all } from './db';

/* The System health history feed (functions/api/system/health/audit-feed.ts), card W-E, 26 Dec 2026. The walk found
   every change twice, once as the named action and once as its database row ("user invite", then "users insert"), and
   records named by a cut-off id ("c23f4d8e-078"), W8-29. */

/** audit_log.occurred_at is text in one ISO shape, so a time window is compared as text in that same shape. */
const iso = (expr: string) => `to_char((${expr}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** A database-row entry (migration 0473's trigger, source 'row') is left out when a named entry was written for the
 *  same record within 10 seconds of it: the named one already says what happened. A row entry with no named twin
 *  stays, so no change goes unlisted. For a query on `audit_log a`. */
export const NOT_A_TWIN = `NOT (a.source = 'row' AND EXISTS (
    SELECT 1 FROM audit_log n
    WHERE n.entity_table = a.entity_table AND n.entity_id = a.entity_id AND n.source <> 'row'
      AND n.occurred_at BETWEEN ${iso(`a.occurred_at::timestamptz - interval '10 seconds'`)}
                            AND ${iso(`a.occurred_at::timestamptz + interval '10 seconds'`)}))`;

const UNIT = `trim(coalesce(p.name, '') || ' ' || coalesce(nullif(u.unit_code, ''), u.unit_number))`;

/* The name people know a record by, per table the trail writes. A table not listed keeps no name, and the feed then
   says only what kind of record it was: never its id. */
const NAME_SQL: Record<string, string> = {
  users: `SELECT id, full_name AS name FROM users WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  cleaners: `SELECT id, full_name AS name FROM cleaners WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  guests: `SELECT id, full_name AS name FROM guests WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  owners: `SELECT id, display_name AS name FROM owners WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  properties: `SELECT id, name FROM properties WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  departments: `SELECT id, name FROM departments WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  units: `SELECT u.id, ${UNIT} AS name FROM units u LEFT JOIN properties p ON p.id = u.property_id
    WHERE u.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  reservations: `SELECT r.id, coalesce(g.full_name, r.external_ref) AS name FROM reservations r LEFT JOIN guests g ON g.id = r.guest_id
    WHERE r.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  tasks: `SELECT t.id, concat_ws(' · ', ${UNIT}, t.title) AS name FROM tasks t LEFT JOIN units u ON u.id = t.unit_id
    LEFT JOIN properties p ON p.id = u.property_id WHERE t.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  // A building's job has no unit (migration 0255): the building names it.
  maintenance_issues: `SELECT m.id, concat_ws(' · ', coalesce(${UNIT}, p.name), m.title) AS name FROM maintenance_issues m
    LEFT JOIN units u ON u.id = m.unit_id LEFT JOIN properties p ON p.id = coalesce(u.property_id, m.property_id)
    WHERE m.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  expenses: `SELECT id, description AS name FROM expenses WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  issued_documents: `SELECT id, doc_no AS name FROM issued_documents WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  owner_statements: `SELECT s.id, o.display_name AS name FROM owner_statements s JOIN owners o ON o.id = s.owner_id
    WHERE s.id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
  // An access rule's record is the department, position or person it is for.
  access_rules: `SELECT id, name FROM departments WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
    UNION ALL SELECT id, name FROM positions WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
    UNION ALL SELECT id, full_name FROM users WHERE id IN (SELECT jsonb_array_elements_text(?::text::jsonb))`,
};

/** The page's records by name, keyed "<table>:<id>", in one query over the tables on the page. If it fails the feed
 *  still shows, with each record named by its kind only. */
export async function feedNames(env: Env, rows: readonly { entity_type: string; entity_id: string }[]): Promise<Record<string, string>> {
  const ids = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!NAME_SQL[r.entity_type]) continue;
    if (!ids.has(r.entity_type)) ids.set(r.entity_type, new Set());
    ids.get(r.entity_type)!.add(String(r.entity_id));
  }
  if (!ids.size) return {};
  const parts: string[] = [];
  const args: string[] = [];
  for (const [table, set] of ids) {
    const sql = NAME_SQL[table];
    const list = JSON.stringify([...set].slice(0, 500));
    parts.push(`SELECT ?::text AS t, x.id::text AS id, x.name FROM (${sql}) x`);
    args.push(table, ...Array<string>((sql.match(/\?/g) ?? []).length).fill(list));
  }
  const found = await all<{ t: string; id: string; name: string | null }>(env, parts.join('\n  UNION ALL '), ...args).catch(() => []);
  const out: Record<string, string> = {};
  for (const f of found) if (f.name && f.name.trim()) out[`${f.t}:${f.id}`] = f.name.trim();
  return out;
}
