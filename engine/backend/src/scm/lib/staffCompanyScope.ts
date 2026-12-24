import { activeCompanyId, houzsCompanyId, mirrorCompanyId } from "./companyScope";
import type { Env } from "../env";
import { isSalesUser } from "../../services/pmsAccess";

export const SCM_SYSTEM_STAFF_ID = "00000000-0000-4000-8000-000000000001";

// ─────────────────────────────────────────────────────────────────────────
// staffCompanyScope.ts — derive which company a salesperson (scm.staff row)
// belongs to, from the Team company grants, so the SO / SI / DR / consignment
// salesperson pickers show only the ACTIVE company's people.
//
// THE LEAK THIS CLOSES: GET /api/scm/staff has no company predicate, so the
// salesperson dropdown listed BOTH companies' salespeople — a Houzs order could
// pick a 2990 salesperson and vice-versa (BUG-HISTORY.md, the salesperson arm of
// the cross-company picker-leak class).
//
// THE RULE (owner 2026-07-19, verbatim: "你就看我们team那边sales under什么公司
// 除非公司是both") — a salesperson's company is whatever their Team assignment
// says, and someone granted BOTH companies belongs to both. scm.staff has NO
// company_id (it is a SHARED master — migration 0083, restated in staff-mirror.ts
// and migrate-2990-staff.mjs), so the attribution is DERIVED, never stored:
//
//   • LINKED row (staff.user_id set → a Houzs User-Management user via migration
//     0066): company set = that user's public.user_companies grants. A user
//     granted {HOUZS, 2990} appears in BOTH pickers; granted {2990} only appears
//     when 2990 is active. "both" falls straight out of set-membership — no
//     special case.
//
//   • LINKED row with ZERO grants: attribute to the HOUZS base company only.
//     The Team backfill's founding rule is "every existing user belongs to Houzs
//     (company 1)" (phase0e-backfill-user-companies.sql rule 1), so an ungranted
//     linked user is a Houzs user by default. We deliberately do NOT mirror
//     companyContext's caller-side FAIL-OPEN ("0 grants = ALL companies") for a
//     LISTED salesperson: applied here it would re-open the very leak we are
//     closing (any ungranted user would surface in BOTH pickers). Real 2990
//     people never depend on this branch — migrate-2990-staff.mjs gives them an
//     explicit 2990 grant, and un-migrated 2990 rows are UNLINKED (next branch).
//
//   • UNLINKED row (staff.user_id NULL): a frozen 2990 import row
//     (migrate-2990-into-houzs.mjs) / a live 2990 mirror row (staff-mirror.ts) —
//     no Houzs user writes it; `user_id IS NULL` is that receiver's own
//     handover flag. Attribute to the mirror-source company 2990. The single
//     exception is the seeded system row (SYSTEM_STAFF_ID), a Houzs artifact,
//     attributed to HOUZS.
//
// Company ids are RESOLVED FROM companies.code (HOUZS / 2990), never hardcoded —
// the ids differ across staging/prod. See scm/lib/companyScope.ts
// houzsCompanyId / mirrorCompanyId.
// ─────────────────────────────────────────────────────────────────────────

export interface StaffScopeCompanyIds {
  active: number;
  /** companies.code === 'HOUZS' — the base company an ungranted LINKED user and
   *  the system row default to. undefined only if the companies master lacks a
   *  HOUZS row (then those rows resolve to no company → hidden, i.e. fail
   *  closed). */
  houzs: number | undefined;
  /** companies.code === '2990' — the mirror-source company UNLINKED rows are
   *  attributed to. undefined only if the master lacks a 2990 row (then unlinked
   *  rows resolve to no company → hidden). */
  mirror: number | undefined;
}

export interface StaffScopeRow {
  id: string;
  user_id: number | null;
}

export function staffCompanyIds(
  row: StaffScopeRow,
  grantsByUserId: Map<number, number[]>,
  ids: Pick<StaffScopeCompanyIds, "houzs" | "mirror">,
  systemStaffId: string,
): number[] {
  if (row.id === systemStaffId) return ids.houzs != null ? [ids.houzs] : [];

  if (row.user_id != null) {
    const grants = grantsByUserId.get(Number(row.user_id));
    if (grants && grants.length > 0) return grants.slice();
    return ids.houzs != null ? [ids.houzs] : [];
  }

  return ids.mirror != null ? [ids.mirror] : [];
}

export function staffRowInActiveCompany(
  row: StaffScopeRow,
  grantsByUserId: Map<number, number[]>,
  ids: StaffScopeCompanyIds,
  systemStaffId: string,
): boolean {
  return staffCompanyIds(row, grantsByUserId, ids, systemStaffId).includes(ids.active);
}

export function filterStaffToCompany<T extends StaffScopeRow>(
  rows: T[],
  grantsByUserId: Map<number, number[]>,
  ids: StaffScopeCompanyIds,
  systemStaffId: string,
): T[] {
  return rows.filter((r) => staffRowInActiveCompany(r, grantsByUserId, ids, systemStaffId));
}

/* ═══════════════════════════════════════════════════════════════════════════
   THE APPLIED PASS — moved here from scm/routes/staff.ts on 2026-08-18.

   The pure rule above had one caller and the rule's own header names the leak
   class it closes, so a SECOND staff picker that never called it was invisible:
   scm/routes/hr.ts GET /pickers returned every active staff row platform-wide
   while its four immediate siblings in the same Promise.all each carried
   `.eq('company_id', co.companyId)`. Chained with GET /staff/by-ids — which is
   deliberately unfiltered because the caller must already hold the ids, and
   which returns EMAIL and PHONE — the leak yielded the other company's staff
   directory from an endpoint whose own comment said the picker was "unscoped by
   design".

   That comment was reasoning from the wrong fact. scm.staff genuinely has no
   company_id (mig 0089 lists it under shared reference data), and it does not
   follow that the picker is unscopable — this file exists precisely because the
   attribution is DERIVED. A helper only one file can reach is a helper the next
   file re-derives or skips, so the applied pass lives with the rule now.
   ═══════════════════════════════════════════════════════════════════════════ */

export type OrgRecord = { position_name: string | null; department_name: string | null };

export interface ContsStaffRecord extends OrgRecord {
  department_side?: string | null;
  role?: string | null;
}

const FIELD_DEPARTMENTS = new Set(["cleaning", "maintenance"]);
const FIELD_ROLES = new Set(["technician", "housekeeper"]);

/* Conts keeps positions in Property OS (public.conts_staff), not in the engine's
   public.positions, so a person counts as sales when either record says so. Only
   the picker reads Property OS: writing it into users.position_id would also put
   them in the engine's sales access cohort. Conts directors also sell, so the
   Property OS Management department is pickable too, and so is everyone in a
   The Conts department except the cleaning and maintenance field staff. */
export function isPickableSalesperson(engineRecord: OrgRecord | undefined, contsRecord: ContsStaffRecord | undefined): boolean {
  const department = (contsRecord?.department_name ?? "").trim().toLowerCase();
  const isContsOffice =
    contsRecord?.department_side === "conts" &&
    !FIELD_DEPARTMENTS.has(department) &&
    !FIELD_ROLES.has((contsRecord.role ?? "").trim().toLowerCase());
  return isSalesUser(engineRecord) || isSalesUser(contsRecord) || department === "management" || isContsOffice;
}

export function rowUserId(r: Record<string, unknown>): number | null {
  const raw = r.user_id ?? r.userId;
  if (raw == null) return null;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function loadGrantsByUserId(
  env: Env,
  userIds: number[],
): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (userIds.length === 0) return map;
  try {
    const placeholders = userIds.map(() => "?").join(",");
    const res = await env.DB.prepare(
      `SELECT user_id, company_id FROM user_companies WHERE user_id IN (${placeholders})`,
    )
      .bind(...userIds)
      .all<{ user_id: number | string; company_id: number | string }>();
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- see above
    for (const row of res.results ?? []) {
      const uid = Number(row.user_id);
      const cid = Number(row.company_id);
      if (!Number.isInteger(uid) || !Number.isInteger(cid) || cid <= 0) continue;
      const arr = map.get(uid);
      if (arr) arr.push(cid);
      else map.set(uid, [cid]);
    }
  } catch {
    // user_companies absent (pre-0f) or a transient DB error — keep the empty
    // map. Never throw: a picker that 500s is worse than one that falls back to
    // the HOUZS-base default for linked rows.
  }
  return map;
}

// The shared scoping pass: filter a raw staff-row set to the caller's ACTIVE
// company via Team grants. Every staff PICKER goes through this — staff.ts
// GET / and GET /pickable, and hr.ts GET /pickers — so the three cannot drift
// on the scope rule. See filterStaffToCompany above and the THREE-STATE
// contract on staff.ts GET /pickable for the full spec.
export async function scopeStaffRowsToActiveCompany(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a Hono Context or the synthetic headless one; see CompanyScopeCtx
  c: any,
  rows: Array<Record<string, unknown>>,
): Promise<{
  scoped: Array<Record<string, unknown>>;
  degrade: boolean;
  failClosed: boolean;
}> {
  const companies = c.get("companies") ?? [];
  if (companies.length === 0) return { scoped: rows, degrade: true, failClosed: false };
  const active = activeCompanyId(c);
  // Multi-company context but no resolvable active company → fail closed.
  if (active == null) return { scoped: [], degrade: false, failClosed: true };
  const linkedIds = Array.from(
    new Set(rows.map(rowUserId).filter((n): n is number => n != null)),
  );
  const grantsByUserId = await loadGrantsByUserId(c.env, linkedIds);
  const ids = { active, houzs: houzsCompanyId(c), mirror: mirrorCompanyId(c) };
  const filtered = filterStaffToCompany(
    rows.map((r) => ({ raw: r, id: String(r.id), user_id: rowUserId(r) })),
    grantsByUserId,
    ids,
    SCM_SYSTEM_STAFF_ID,
  ).map((s) => s.raw);
  return { scoped: filtered, degrade: false, failClosed: false };
}

export function alwaysPickableStaffIds(
  roster: Array<Record<string, unknown>>,
  callerHouzsUserId: number | null,
  includeIds: readonly string[],
): Set<string> {
  const out = new Set<string>();
  for (const id of includeIds) {
    const trimmed = id.trim();
    if (trimmed) out.add(trimmed);
  }
  if (callerHouzsUserId != null && Number.isFinite(callerHouzsUserId)) {
    for (const r of roster) {
      if (rowUserId(r) === callerHouzsUserId) {
        out.add(String(r.id));
        break;
      }
    }
  }
  return out;
}

export function unionAlwaysPickable(
  roster: Array<Record<string, unknown>>,
  narrowed: Array<Record<string, unknown>>,
  alwaysIds: ReadonlySet<string>,
): Array<Record<string, unknown>> {
  const keep = new Set(narrowed.map((r) => String(r.id)));
  return roster.filter((r) => {
    const id = String(r.id);
    return keep.has(id) || alwaysIds.has(id);
  });
}

export const MAX_INCLUDE_IDS = 50;

export function parseIncludeIds(raw: string | undefined | null): string[] | null {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return [];
  const ids = Array.from(
    new Set(
      trimmed
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0),
    ),
  );
  return ids.length > MAX_INCLUDE_IDS ? null : ids;
}
