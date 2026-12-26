// ─────────────────────────────────────────────────────────────────────────
// salesScope.ts — row-level "own / downline" visibility for the SCM
// sales-side documents (sales orders, delivery orders, sales invoices,
// consignment orders).
//
// HOUZS VOCABULARY (2026-07 fix — this was the non-admin 500):
//   · The caller identity must be the REAL Houzs user (integer public.users
//     id from c.get('houzsUser')), NOT c.get('user').id — the SCM auth
//     bridge pins user.id to ONE system scm.staff uuid, and feeding that
//     uuid into the old sales_reps integer lookup threw
//     "invalid input syntax for type integer" → 500 for every caller
//     without scm.so.view_all.
//   · The scope this returns is a list of scm.staff UUIDs (matching the
//     `salesperson_id` column stamped from the mig-0066 staff picker), NOT
//     Houzs integer user ids. Integer ids against the uuid column would
//     22P02 the PostgREST filter — the second half of the same 500.
//
// VISIBILITY RULE (owner spec, 2026-07): view-all callers (`*` wildcard or
// `scm.so.view_all`) are unrestricted; everyone else sees SELF + FULL
// REPORTING CHAIN — every user under them in the public.users.manager_id
// tree, any depth (services/orgScope.ts), and on Conts every user under them
// in Property OS's Reports to (contsReportUserIds below). This supersedes the old
// sales_reps-subtree tier AND the old "non-reps see all" fallback: a
// non-admin caller without view_all is ALWAYS scoped now.
//
// Keep this as the single source of truth so every sales-doc list/detail
// scopes identically.
// ─────────────────────────────────────────────────────────────────────────

import type { Env } from "../../types";
import { subtreeUserIds } from "../../services/orgScope";

/* An all-zeros uuid no scm.staff row ever carries (the seeded system row is
   …-000000000001). Returned instead of an EMPTY scope list because
   PostgREST rejects an empty `in.()` filter (400 → the routes would 500);
   a one-element impossible id keeps `.in('salesperson_id', scope)` valid
   while matching nothing — fail closed, never open. */
const MATCH_NOTHING_STAFF_ID = "00000000-0000-0000-0000-000000000000";

/**
 * Conts: the engine accounts under the caller in Property OS's reporting line (System > Users > Reports to,
 * public.conts_staff.manager_id, migration-pg 0299), at any depth, matched by email, as the project screens read it
 * (services/renovation/teamScope.ts). Property OS signs people on without ever filling the engine's own
 * users.manager_id, so without this a Conts manager saw only their own orders (owner, 26 Dec 2026: "a manager sees
 * their reports' as well"). Empty when the view is missing (a Houzs-only database) or the read fails: the engine's own
 * line then stands alone, never anything wider.
 */
async function contsReportUserIds(env: Env, houzsUserId: number): Promise<number[]> {
  try {
    // UNION (not UNION ALL) drops rows already seen, so a reporting loop ends instead of recursing forever.
    const rows = await env.DB.prepare(
      `WITH RECURSIVE team AS (
         SELECT s.id::text AS id, lower(s.email) AS email
           FROM conts_staff s JOIN users me ON lower(me.email) = lower(s.email)
          WHERE me.id = ?
         UNION
         SELECT s.id::text, lower(s.email) FROM conts_staff s JOIN team t ON to_jsonb(s)->>'manager_id' = t.id
       )
       SELECT u.id FROM users u WHERE lower(u.email) IN (SELECT email FROM team)`,
    ).bind(houzsUserId).all<{ id: number | string }>();
    return rows.results.map((r) => Number(r.id)).filter((id) => Number.isFinite(id));
  } catch (e) {
    console.log(`[salesScope] reporting line read failed for user=${houzsUserId}: ${String(e instanceof Error ? e.message : e).slice(0, 160)}`);
    return [];
  }
}

/**
 * The scm.staff uuids (salesperson_id vocabulary) a caller may see, or
 * null for "no restriction". `canViewAll` is computed by the caller via
 * the Houzs `scm.so.view_all` permission (Owner + IT Admin pass via `*`).
 *
 * `houzsUserId` is the REAL caller's public.users integer id
 * (c.get('houzsUser')?.id) — never the bridge's pinned staff uuid.
 * An absent id (should not happen on an authed request) scopes to
 * nothing rather than everything.
 */
export async function resolveSalesScopeIds(
  sb: any,
  env: Env,
  houzsUserId: number | null | undefined,
  canViewAll: boolean,
): Promise<string[] | null> {
  if (canViewAll) return null; // view-all tier
  if (houzsUserId == null || !Number.isFinite(Number(houzsUserId))) {
    return [MATCH_NOTHING_STAFF_ID];
  }
  // Self + full downline chain (users.manager_id tree, cycle-guarded).
  const engineLine = await subtreeUserIds(env, Number(houzsUserId));
  const userIds = [...new Set([...engineLine, ...(await contsReportUserIds(env, Number(houzsUserId)))])];
  // Map integer user ids → scm.staff uuids via the mig-0066 sync link
  // (staff.user_id). Every non-disabled user has a deterministic staff row
  // (md5('houzs-user:'||id)::uuid) from the 0066 backfill + trigger.
  const { data, error } = await sb
    .from("staff")
    .select("id")
    .in("user_id", userIds);
  if (error) {
    // Fail CLOSED (own/none) — never fail open to the whole book.
    console.log(
      `[salesScope] staff uuid lookup failed for user=${houzsUserId}: ${error.message}`,
    );
    return [MATCH_NOTHING_STAFF_ID];
  }
  const ids = ((data ?? []) as Array<{ id?: string }>)
    .map((r) => r.id)
    .filter((x): x is string => !!x);
  return ids.length > 0 ? ids : [MATCH_NOTHING_STAFF_ID];
}

/**
 * True when a single document's salesperson_id falls OUTSIDE the caller's
 * scope — used by detail/print reads to answer 404 (indistinguishable from a
 * nonexistent doc_no), matching the POS self-scope hatch's behavior.
 */
export async function salesDocOutOfScope(
  sb: any,
  env: Env,
  houzsUserId: number | null | undefined,
  canViewAll: boolean,
  salespersonId: number | string | null | undefined,
): Promise<boolean> {
  const ids = await resolveSalesScopeIds(sb, env, houzsUserId, canViewAll);
  if (ids === null) return false; // unrestricted
  return salespersonId == null || !ids.includes(String(salespersonId));
}

/* ── SALES ORDERS ONLY: shared orders + open-to-all ─────────────────────────
   Owner 2026-09-09: a Sales Order can be shared with several salespeople, who
   all see and edit it equally ("接手的几位 sales person 都有权限"). Migration
   20260909T1000 added `collaborator_staff_ids` (what was granted) and the
   trigger-maintained `access_staff_ids` (salesperson_id + collaborators), and
   the two helpers below are the ONLY place a scoped SO read should express the
   rule. Everything else on the sales side — SI, delivery returns,
   consignment, quotes, reports, AR reconciliation — deliberately keeps
   `.in('salesperson_id', …)`: those documents snapshot the rep who sold the
   order, which is what commission is booked from. See docs/modules/
   so-handover.md §"Reach".

   Conts (owner, 26 Dec 2026, decision 2 option A: a salesperson sees their own
   whole chain) moves two documents onto the order's rule: a DELIVERY ORDER is
   seen by whoever may see its sales order (applyDoScope / doDocOutOfScope
   below), and a renovation QUOTATION by its salesperson or by whoever may see
   the order it became (lib/renovation-quotation-scope.ts). Visibility only:
   commission is still booked from each document's own salesperson.

   Owner 2026-09-11: the same two helpers also honour `open_to_all` (boolean,
   mig 20260911T1500) — an order flagged open is visible to (and, subject to the
   unchanged state locks, editable by) EVERY caller, bypassing access_staff_ids.
   It is visibility only: attribution, commission and the per-person money
   endpoints (/mine, /my-mtd — which scope on the caller's own staff uuid, not
   these helpers) are untouched. See docs/modules/sales-order.md.              */

/**
 * Apply the caller's row-level scope to a query over `mfg_sales_orders` or its
 * payment-totals VIEW. Replaces `.in('salesperson_id', scopeIds)` one-for-one:
 * a null scope is unrestricted, and the match-nothing sentinel still matches
 * nothing (no order carries the all-zeros uuid).
 *
 * `access_staff_ids` is empty for an order with a NULL salesperson_id, so such
 * rows stay invisible to a scoped caller exactly as they are today.
 */
export function applySoScope<T>(q: T, scopeIds: string[] | null): T {
  if (!scopeIds) return q;
  // Conts (owner, 25 Nov 2026): an order with no salesperson is open to everyone (soDocOutOfScope, same rule).
  /* "in my scope OR open to all". A single PostgREST or= of one array-overlap
     (access_staff_ids && scope) plus one scalar (open_to_all is true) — NOT the
     two-array `in.(…) , ov.{…}` nesting 20260909T1000 deliberately avoided; the
     only commas here are the array literal's. open_to_all is a boolean on both
     the base table and the payment-totals VIEW (mig 20260911T1500), so this is
     valid whether `q` reads the table or the view. The match-nothing sentinel
     still matches nothing on the overlap term (no order carries the all-zeros
     uuid); such a caller now additionally sees open orders, which is the point. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout this module.
  return (q as any).or(soScopeOr(scopeIds)) as T;
}

/** The SO rule as one PostgREST or= body, for `mfg_sales_orders` itself or for an embed of it (applyDoScope). */
function soScopeOr(scopeIds: readonly string[]): string {
  return `access_staff_ids.ov.{${scopeIds.join(",")}},open_to_all.is.true,salesperson_id.is.null`;
}

/** The columns of an order the SO rule reads, as PostgREST returns them. */
export interface SoScopeRow {
  salesperson_id?: string | null;
  access_staff_ids?: readonly (string | null)[] | null;
  open_to_all?: boolean | null;
}

/** The SO rule for an order already read with SO_SCOPE_COLS: shared with someone in the scope, open to all, or sold by
 *  nobody. The same answer applySoScope gives in SQL and soDocOutOfScope gives for one document. */
export function soRowInScope(so: SoScopeRow, scopeIds: readonly string[]): boolean {
  if (so.open_to_all === true || so.salesperson_id === null) return true;
  return soRowSoldByScope(so, scopeIds);
}

/** The order is sold by someone in the scope: its salesperson or one it is shared with (access_staff_ids), never just
 *  because it is open to all or has no salesperson. "Their own orders", for showing selling money on them. */
export function soRowSoldByScope(so: SoScopeRow, scopeIds: readonly string[]): boolean {
  const access = (so.access_staff_ids ?? []).filter((x): x is string => !!x);
  if (access.length > 0) return access.some((a) => scopeIds.includes(a));
  return so.salesperson_id != null && scopeIds.includes(so.salesperson_id);
}

export const SO_SCOPE_COLS = "salesperson_id, access_staff_ids, open_to_all";

/* ── DELIVERY ORDERS follow their sales order (Conts, owner 26 Dec 2026) ──────
   A scoped caller sees the delivery orders of the sales orders they may see:
   their own and their reports', those shared with them, those open to all and
   those with no salesperson. A delivery order linked to no sales order is no
   one's chain and stays hidden from them; view-all callers are untouched.

   The DO carries only a snapshot of the salesperson, which goes stale when an
   order is handed over and is empty on an order sold by no one, so the list
   joins each DO to its order instead (PostgREST resource embedding, as the GRN
   list's supplier filter does). The embed is EMPTY, so it filters without
   adding a column to the row: `doScopeSelect` and `applyDoScope` always go
   together, an or= on an embed the select does not name is a 400. */
export const DO_SO_SCOPE_EMBED = "so_scope:mfg_sales_orders!so_doc_no!inner()";

/** The DO select with the order embed the scope filters on, for a scoped caller. */
export function doScopeSelect(cols: string, scopeIds: string[] | null): string {
  return scopeIds ? `${cols}, ${DO_SO_SCOPE_EMBED}` : cols;
}

/** Keep only the delivery orders whose sales order the caller may see. The query must select doScopeSelect(…). */
export function applyDoScope<T>(q: T, scopeIds: string[] | null): T {
  if (!scopeIds) return q;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout this module.
  return (q as any).or(soScopeOr(scopeIds), { referencedTable: "so_scope" }) as T;
}

/** The single-document form of applyDoScope, for a DO read by address: true answers 404. A DO whose order cannot be
 *  read is refused, never shown. */
export async function doDocOutOfScope(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout this module.
  sb: any,
  env: Env,
  houzsUserId: number | null | undefined,
  canViewAll: boolean,
  soDocNo: string | null | undefined,
): Promise<boolean> {
  const ids = await resolveSalesScopeIds(sb, env, houzsUserId, canViewAll);
  if (ids === null) return false; // unrestricted
  if (!soDocNo) return true;
  const { data, error } = await sb.from("mfg_sales_orders").select(SO_SCOPE_COLS).eq("doc_no", soDocNo).maybeSingle();
  if (error || !data) return true;
  return !soRowInScope(data as SoScopeRow, ids);
}

/**
 * The single-document form, for SO detail / print / mutation gates that answer
 * 404 rather than 403. Pass the row's `access_staff_ids` — the caller is in
 * scope if ANY of their staff uuids appears in it.
 *
 * `accessStaffIds` absent or empty falls back to the `salespersonId` test, so a
 * gate whose read has not been given the column keeps TODAY's behaviour rather
 * than opening up: a collaborator would be refused, never a stranger admitted.
 *
 * `openToAll` true short-circuits to in-scope for everyone (mig 20260911T1500).
 * A gate whose read has not been given the column passes `undefined`, which is
 * falsy, so it keeps TODAY's behaviour — fail-safe, never fail-open.
 */
export async function soDocOutOfScope(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout this module (see the four functions around it); typing it here alone would describe a contract the rest of the file does not keep.
  sb: any,
  env: Env,
  houzsUserId: number | null | undefined,
  canViewAll: boolean,
  doc: {
    salespersonId?: number | string | null;
    accessStaffIds?: readonly (string | null)[] | null;
    openToAll?: boolean | null;
  },
): Promise<boolean> {
  if (doc.openToAll) return false; // open to all — in scope for everyone
  /* Conts (owner, 25 Nov 2026): an order with no salesperson is open to everyone, so anyone can pick it up and edit
     it. Strictly null: a gate whose read did not select the column passes undefined and keeps the old rule. */
  if (doc.salespersonId === null) return false;
  const ids = await resolveSalesScopeIds(sb, env, houzsUserId, canViewAll);
  if (ids === null) return false; // unrestricted
  const access = (doc.accessStaffIds ?? []).filter((x): x is string => !!x);
  if (access.length > 0) return !access.some((a) => ids.includes(String(a)));
  return doc.salespersonId == null || !ids.includes(String(doc.salespersonId));
}

/**
 * The caller's OWN scm.staff uuid (mig 0066 deterministic row, linked by
 * staff.user_id), or null when the sync row is missing. Used for
 * self-attribution (SO create stamp, /mine, /my-mtd) — the bridge's pinned
 * system staff uuid must never be used for per-person attribution.
 */
export async function resolveCallerStaffId(
  sb: any,
  houzsUserId: number | null | undefined,
): Promise<string | null> {
  if (houzsUserId == null || !Number.isFinite(Number(houzsUserId))) return null;
  const { data } = await sb
    .from("staff")
    .select("id")
    .eq("user_id", Number(houzsUserId))
    .maybeSingle();
  return ((data as { id?: string } | null)?.id as string | undefined) ?? null;
}

/** The staff uuid to stamp as a new order's created_by: the signed-in person's own
 *  staff row, else the bridge's system uuid (headless agent, or no staff row). */
export async function resolveCreatorStaffId(
  sb: Parameters<typeof resolveCallerStaffId>[0],
  houzsUserId: number | null | undefined,
  systemStaffId: string,
): Promise<string> {
  return (await resolveCallerStaffId(sb, houzsUserId)) ?? systemStaffId;
}

/**
 * The REVERSE of resolveCallerStaffId: the public.users id behind one scm.staff
 * uuid, or null when there is none — an AutoCount-imported staff row carries no
 * `user_id`, and so does a deleted account.
 *
 * Used to address a NOTIFICATION at the people a document names: its
 * `requested_by` / `salesperson_id` are staff uuids, while the announcements
 * machinery targets integer user ids. Returns null (never throws) on a DB
 * error — every caller is a best-effort notifier, none of them a gate, so a
 * failed lookup must cost a notice and nothing else.
 */
export async function resolveUserIdByStaffId(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout this module (see the four functions above); typing it here alone would describe a contract the rest of the file does not keep.
  sb: any,
  staffId: string | null | undefined,
): Promise<number | null> {
  if (!staffId) return null;
  const { data, error } = await sb
    .from("staff")
    .select("user_id")
    .eq("id", staffId)
    .maybeSingle();
  if (error) {
    console.log(`[salesScope] staff -> user lookup failed for ${staffId}: ${error.message}`);
    return null;
  }
  const uid = Number((data as { user_id?: number | string | null } | null)?.user_id);
  return Number.isFinite(uid) && uid > 0 ? uid : null;
}
