// Conts only: the store review copy serves nothing until it has seen that its database and its REST key are the copy's.
import { getSql } from "../db/pg";
import type { ReviewBindings } from "./env";

/** The copy's database login, made when the copy is built. No live Worker signs in with this name. */
export const REVIEW_LOGIN = "review_app";
/** One row, one `id`. Only the copy has this table. */
export const MARKER_TABLE = "review_copy_marker";
const REST_TIMEOUT_MS = 5000;

/** Runs one statement and hands back its rows. */
export type Query = (sql: string) => Promise<Record<string, unknown>[]>;

const markerOf = (rows: ReadonlyArray<Record<string, unknown>>): string =>
  rows.length === 1 ? String(rows[0]?.id ?? "") : "";

/** Why this is not the copy's database; empty when it is. The login first, then that the REST API reaches the same one. */
export async function proveDatabase(query: Query, restMarker: () => Promise<string>): Promise<string[]> {
  const me = (await query(
    `SELECT current_user::text AS who,
            (SELECT (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication)::int
               FROM pg_roles WHERE rolname = current_user) AS powerful,
            (SELECT count(*)::int FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member
              WHERE r.rolname = current_user) AS memberships`,
  )).at(0);
  if (me?.who !== REVIEW_LOGIN) return [`the database login is not ${REVIEW_LOGIN}`];
  if (Number(me.powerful) !== 0) return ["the database login is a powerful role"];
  if (Number(me.memberships) !== 0) return ["the database login is a member of another role"];
  const mark = markerOf(await query(`SELECT id::text AS id FROM public.${MARKER_TABLE} LIMIT 2`));
  if (!mark) return ["the review marker is missing"];
  if ((await restMarker()) !== mark) return ["the REST API does not reach the same database"];
  return [];
}

async function restMarkerOf(url: string, key: string): Promise<string> {
  const res = await fetch(`${url}/rest/v1/${MARKER_TABLE}?select=id&limit=2`, {
    headers: { apikey: key, authorization: `Bearer ${key}`, "accept-profile": "public" },
    signal: AbortSignal.timeout(REST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`the REST API answered ${res.status}`);
  return markerOf((await res.json()) as Array<Record<string, unknown>>);
}

export async function readProof(env: ReviewBindings): Promise<string[]> {
  const sql = getSql(env.HYPERDRIVE?.connectionString ?? "");
  try {
    return await proveDatabase(
      async (text) => (await sql.unsafe(text)) as unknown as Record<string, unknown>[],
      () => restMarkerOf(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
    );
  } finally {
    await sql.end({ timeout: 1 }).catch((err: unknown) => {
      console.warn("[review] a database connection did not close:", err instanceof Error ? err.message : String(err));
    });
  }
}
