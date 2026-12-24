import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Env as HouzsEnv } from "../types";

export type Env = HouzsEnv;

export interface Variables {
  user: User;
  supabase: SupabaseClient<any, any, any>;
  // The REAL Houzs session user (integer id), stashed by middleware/auth BEFORE
  // `user` is overwritten with the scm.staff system identity. It is the ONLY
  // per-person identity inside /api/scm/* — `user.id` is the pinned system staff
  // uuid, shared by every caller. Use it for PUBLIC-schema lookups (e.g. the
  // salesperson's active exhibition project) AND as the input to the scm.staff
  // identity bridge, which is BUILT: migration 0066 links every non-disabled user
  // to a deterministic staff row via staff.user_id, read by
  // resolveCallerStaffId / resolveSalesScopeIds (scm/lib/salesScope.ts).
  // `permissions` / `permissions_set` are mirrored from the AuthUser so SCM
  // route handlers can gate on flat-key permissions (e.g. scm.config.write)
  // against the REAL caller — never against scm.staff.role which the bridge
  // hardcodes to one super_admin row.
  houzsUser: {
    id: number;
    email?: string;
    name?: string | null;
    position_name?: string | null;
    position_policy?: import("../services/positionPolicyRows").PositionPolicyRow | null;
    department_name?: string | null;
    permissions?: string[];
    permissions_set?: Set<string>;
    position_capabilities?: string[];
  } | undefined;
  /** Set true by scmAreaGuard when a WRITE was admitted via its capability
   *  writeBypass (the caller lacks the area level but holds an operational
   *  capability). The handler MUST then enforce the exact capability verb —
   *  the guard only proved the caller holds SOME qualifying capability, not
   *  that this specific transition is theirs. Absent/false = normal access. */
  scmWriteBypassed?: boolean;
  cancelExecutionAdmitted?: boolean;
  // The DOOR this request's session was minted at (mig 0120) — 'pos' when it
  // came from the POS PIN login, undefined otherwise. Set by the GLOBAL
  // middleware/auth (which runs before this sub-app) and, unlike `user`, NOT
  // overwritten by the SCM auth bridge — which is the whole point: it is the
  // only per-REQUEST provenance fact that survives into /api/scm/*, and the
  // only thing here a caller cannot assert about itself. Read by the SO
  // pricing envelope (routes/mfg-sales-orders.ts isPosTabletCaller). Optional:
  // undefined = not-POS, the safe direction on every legacy / non-POS session.
  sessionOrigin?: string;
  companyId?: number;
  companyCode?: string;
  allowedCompanyIds?: number[];
  companies?: Array<{ id: number; code: string; name: string }>;
}
