import type { Env } from "../../types";
import { subtreeUserIds } from "../../services/orgScope";

/* An all-zeros uuid no scm.staff row ever carries (the seeded system row is
   …-000000000001). Returned instead of an EMPTY scope list because
   PostgREST rejects an empty `in.()` filter (400 → the routes would 500);
   a one-element impossible id keeps `.in('salesperson_id', scope)` valid
   while matching nothing — fail closed, never open. */
const MATCH_NOTHING_STAFF_ID = "00000000-0000-0000-0000-000000000000";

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
  if (canViewAll) return null;
  if (houzsUserId == null || !Number.isFinite(Number(houzsUserId))) {
    return [MATCH_NOTHING_STAFF_ID];
  }
  const userIds = await subtreeUserIds(env, Number(houzsUserId));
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

export async function salesDocOutOfScope(
  sb: any,
  env: Env,
  houzsUserId: number | null | undefined,
  canViewAll: boolean,
  salespersonId: number | string | null | undefined,
): Promise<boolean> {
  const ids = await resolveSalesScopeIds(sb, env, houzsUserId, canViewAll);
  if (ids === null) return false;
  return salespersonId == null || !ids.includes(String(salespersonId));
}

/* ── SALES ORDERS ONLY: shared orders + open-to-all ─────────────────────────
   Owner 2026-09-09: a Sales Order can be shared with several salespeople, who
   all see and edit it equally ("接手的几位 sales person 都有权限"). Migration
   20260909T1000 added `collaborator_staff_ids` (what was granted) and the
   trigger-maintained `access_staff_ids` (salesperson_id + collaborators), and
   the two helpers below are the ONLY place a scoped SO read should express the
   rule. Everything else on the sales side — DO, SI, delivery returns,
   consignment, quotes, reports, AR reconciliation — deliberately keeps
   `.in('salesperson_id', …)`: those documents snapshot the rep who sold the
   order, which is what commission is booked from. See docs/modules/
   so-handover.md §"Reach".

   Owner 2026-09-11: the same two helpers also honour `open_to_all` (boolean,
   mig 20260911T1500) — an order flagged open is visible to (and, subject to the
   unchanged state locks, editable by) EVERY caller, bypassing access_staff_ids.
   It is visibility only: attribution, commission and the per-person money
   endpoints (/mine, /my-mtd — which scope on the caller's own staff uuid, not
   these helpers) are untouched. See docs/modules/sales-order.md.              */

export function applySoScope<T>(q: T, scopeIds: string[] | null): T {
  if (!scopeIds) return q;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped throughout this module.
  return (q as any).or(
    `access_staff_ids.ov.{${scopeIds.join(",")}},open_to_all.is.true,salesperson_id.is.null`,
  ) as T;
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
  if (doc.openToAll) return false;
  /* Conts (owner, 25 Nov 2026): an order with no salesperson is open to everyone, so anyone can pick it up and edit
     it. Strictly null: a gate whose read did not select the column passes undefined and keeps the old rule. */
  if (doc.salespersonId === null) return false;
  const ids = await resolveSalesScopeIds(sb, env, houzsUserId, canViewAll);
  if (ids === null) return false;
  const access = (doc.accessStaffIds ?? []).filter((x): x is string => !!x);
  if (access.length > 0) return !access.some((a) => ids.includes(String(a)));
  return doc.salespersonId == null || !ids.includes(String(doc.salespersonId));
}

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

export async function resolveCreatorStaffId(
  sb: Parameters<typeof resolveCallerStaffId>[0],
  houzsUserId: number | null | undefined,
  systemStaffId: string,
): Promise<string> {
  return (await resolveCallerStaffId(sb, houzsUserId)) ?? systemStaffId;
}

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
