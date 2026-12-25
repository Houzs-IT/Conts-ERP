// ─────────────────────────────────────────────────────────────────────────
// attachment-access.ts — who may stream which R2 key through
// GET /api/projects/attachments/:key (security finding DC-01, 15 Dec 2026).
//
// The route used to hand any signed-in user any object in the bucket by key.
// On the Conts deployment POD_BUCKET, SO_ITEM_PHOTOS, PUBLIC_ASSETS and SLIPS
// are one bucket, so that meant mail attachments (mail/<id>/...), printed
// documents and payment slips too. A key is now served only when BOTH hold:
//
//   1. ALLOWLIST. The key has one of the shapes this router itself writes for
//      a project, and names the project (or task) it belongs to:
//        projects/<projectId>/...              attachments, ledger receipts,
//                                              payment proof, stock records,
//                                              defect photos, sales reports
//        project-phase-photos/<projectId>/...  setup / dismantle / schedule
//        task-attach/<checklistItemId>/...     per-task attachments
//        slips/...                             a crew POD photo, ONLY when a
//                                              project_phase_photos row files it
//      Anything else (mail/, doc-pdfs/, brands/, a bare key) is refused. So are
//      "..", ".", empty segments, backslashes, control characters, a "%" left
//      after decoding, and an encoded slash, backslash or dot in the raw path.
//
//   2. RECORD. The project the key names is in the caller's active company,
//      and the caller may open that project: the same rule as the project page
//      (projects.list page access, or projects.read / projects.write) with the
//      helper / storekeeper crew rule on top. Someone only crewed on the event
//      (the phase-photo rule) gets its phase and POD photos and nothing else.
//      What the project page (GET /:id) hides from this person stays hidden:
//      ledger receipts (FINANCIAL), payment proof (PAYMENT), Quotation /
//      Agreement task files (WF_SENSITIVE), Setup & Dismantle document task
//      files (SETUP_DISMANTLE), and sales-report files outside their own and
//      their downline's.
//
// Every refusal is a 404 with the same body as a missing object, so a key
// cannot be used to learn whether another company's project or file exists.
// ─────────────────────────────────────────────────────────────────────────
import type { Env } from "../../types";
import type { AuthUser } from "../../services/auth";
import { activeCompanySql } from "../../scm/lib/companyScope";
import { hasPermission } from "../../services/permissions";
import { meetsLevel, type AccessLevel } from "../../services/pageAccess";
import { isCrewScopedUser } from "../../services/projectGates";
import { financeHiddenForUser, getPmsAccess, isFinanceViewer, isSensitiveChecklistItem, isSetupDismantleSection } from "../../services/pmsAccess";
import { scopeSalesReportsForUser } from "../../services/orgScope";
import { getUserPhasesOnProject } from "../../services/projects";

export type AttachmentKey =
  | { kind: "project"; projectId: number; file: string }
  | { kind: "phase"; projectId: number }
  | { kind: "task"; itemId: number }
  | { kind: "slip" };

/** Encoded "/", "\" or "." (and a double-encoded anything) in the request path. A legitimate key never needs one. */
const ENCODED_SEPARATOR = /%(2f|5c|2e|25)/i;

/** True when the raw request path smuggles a separator past the router in encoded form. */
export function hasEncodedSeparator(rawPath: string): boolean {
  return ENCODED_SEPARATOR.test(rawPath);
}

const positiveId = (s: string): number | null => (/^[1-9]\d{0,9}$/.test(s) ? Number(s) : null);

/** The allowlisted shape of a key, or null when the key is not one this route may serve. */
export function parseAttachmentKey(key: string): AttachmentKey | null {
  if (!key || key.length > 512) return null;
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (/[\u0000-\u001f\u007f\\%]/.test(key)) return null;
  const parts = key.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  const [head, second] = parts;
  if (head === "projects" || head === "project-phase-photos") {
    if (parts.length < 3) return null;
    const projectId = positiveId(second);
    if (projectId === null) return null;
    return head === "projects"
      ? { kind: "project", projectId, file: parts.slice(2).join("/") }
      : { kind: "phase", projectId };
  }
  if (head === "task-attach") {
    if (parts.length < 3) return null;
    const itemId = positiveId(second);
    return itemId === null ? null : { kind: "task", itemId };
  }
  if (head === "slips") return parts.length >= 2 ? { kind: "slip" } : null;
  return null;
}

type ProjectRow = { id: number; pic_id: number | null; created_by: number | null };

/** The project a parsed key belongs to, in the caller's active company, or null. */
async function projectFor(c: AccessCtx, key: string, parsed: AttachmentKey): Promise<ProjectRow | null> {
  const coSql = activeCompanySql(c, "p.company_id");
  const cols = "p.id, p.pic_id, p.created_by";
  if (parsed.kind === "project" || parsed.kind === "phase") {
    return c.env.DB.prepare(`SELECT ${cols} FROM projects p WHERE p.id = ?${coSql}`)
      .bind(parsed.projectId)
      .first<ProjectRow>();
  }
  if (parsed.kind === "task") {
    // project_checklist carries its own company_id (mig 0093); the parent project must be ours as well.
    return c.env.DB.prepare(
      `SELECT ${cols} FROM project_checklist pc JOIN projects p ON p.id = pc.project_id
        WHERE pc.id = ?${activeCompanySql(c, "pc.company_id")}${coSql}`,
    )
      .bind(parsed.itemId)
      .first<ProjectRow>();
  }
  // A slip key is served only as a project's POD photo: the row that files it names the project.
  return c.env.DB.prepare(
    `SELECT ${cols} FROM project_phase_photos pp JOIN projects p ON p.id = pp.project_id
      WHERE pp.r2_key = ?${coSql} ORDER BY pp.id LIMIT 1`,
  )
    .bind(key)
    .first<ProjectRow>();
}

export interface AccessCtx {
  env: Env;
  get(key: string): unknown;
}

const level = (user: AuthUser, page: string): AccessLevel =>
  ((user.page_access as Record<string, AccessLevel | undefined> | undefined)?.[page] ?? "none") as AccessLevel;

const grantedOf = (user: AuthUser) =>
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a hand-built user (tests, scripts) has no Set; same fallback as requirePermission
  user.permissions_set ?? user.permissions;

/**
 * How far this caller may open project `p`:
 *   "full"  the project page (GET /:id): projects.list page access, or projects.read / projects.write, with the
 *           helper / storekeeper rule on top (only events they are crewed on);
 *   "crew"  only the phase photos of an event they are crewed on (GET /:id/phase-photos), nothing else;
 *   null    nothing.
 */
async function projectTier(c: AccessCtx, user: AuthUser, p: ProjectRow): Promise<"full" | "crew" | null> {
  const granted = grantedOf(user);
  if (hasPermission(granted, "*")) return "full";
  const crewed = async () => (await getUserPhasesOnProject(c.env, p.id, user.id, user.name)).length > 0;
  const pageOpen =
    hasPermission(granted, "projects.read") ||
    hasPermission(granted, "projects.write") ||
    meetsLevel(level(user, "projects.list"), "partial");
  if (isCrewScopedUser(user)) {
    if (!(await crewed())) return null;
    return pageOpen ? "full" : "crew";
  }
  if (pageOpen) return "full";
  return (await crewed()) ? "crew" : null;
}

/** GET /:id's money strips: the ledger for a position without FINANCIAL (and, for a Conts account with no position,
 *  the Permissions chart's money rule), payment proof for a position without PAYMENT. */
function mayOpenMoneyFile(user: AuthUser, p: ProjectRow, file: string): boolean {
  if (file.startsWith("ledger-")) {
    return user.position_id != null ? getPmsAccess(user, p).canFinancial : !financeHiddenForUser(user);
  }
  if (file.startsWith("payment-")) {
    return user.position_id == null || getPmsAccess(user, p).canPayment;
  }
  return true;
}

/** GET /:id's sales-report scoping: a non-director sees only their own and their downline's report files. */
async function mayOpenSalesReport(c: AccessCtx, user: AuthUser, p: ProjectRow, key: string): Promise<boolean> {
  const canSeeAll = isFinanceViewer(user) || hasPermission(grantedOf(user), "service_cases.manage");
  if (canSeeAll) return true;
  const row = await c.env.DB.prepare(
    `SELECT uploaded_by FROM project_sales_reports WHERE project_id = ? AND r2_key = ? ORDER BY id LIMIT 1`,
  )
    .bind(p.id, key)
    .first<{ uploaded_by: number | null }>();
  // A file no report row names has no rep: fail closed, as the scoping does.
  if (!row) return false;
  return (await scopeSalesReportsForUser(c.env, user.id, [row], false)).length > 0;
}

/** GET /:id's checklist strips: Quotation / Agreement (WF_SENSITIVE) rows and the Setup & Dismantle document rows
 *  (except the SALES PIC deliverables) take their attachments with them. */
async function mayOpenTaskFile(c: AccessCtx, user: AuthUser, p: ProjectRow, itemId: number): Promise<boolean> {
  if (user.position_id == null) return true; // position-gated there too: un-migrated users keep legacy access
  const pms = getPmsAccess(user, p);
  if (pms.canSensitive && pms.canSetupDismantle) return true;
  const item = await c.env.DB.prepare(
    `SELECT pc.title, pc.role_label, s.name AS section_name
       FROM project_checklist pc LEFT JOIN project_checklist_sections s ON s.id = pc.section_id
      WHERE pc.id = ?`,
  )
    .bind(itemId)
    .first<{ title: string | null; role_label: string | null; section_name: string | null }>();
  if (!item) return false;
  if (!pms.canSensitive && isSensitiveChecklistItem(item)) return false;
  if (
    !pms.canSetupDismantle &&
    isSetupDismantleSection({ name: item.section_name }) &&
    !String(item.role_label ?? "").trim().toUpperCase().startsWith("SALES PIC")
  ) {
    return false;
  }
  return true;
}

/**
 * May the signed-in caller stream `key`? False for every key outside the allowlist, every key whose project is not
 * in the caller's active company, every key whose project the caller may not open, and every file the project page
 * itself would hide from them. A crew member without project access gets the phase and POD photos only.
 */
export async function mayStreamAttachment(c: AccessCtx, key: string): Promise<boolean> {
  const user = c.get("user") as AuthUser | undefined;
  if (!user) return false;
  const parsed = parseAttachmentKey(key);
  if (!parsed) return false;
  const project = await projectFor(c, key, parsed);
  if (!project) return false;
  const tier = await projectTier(c, user, project);
  if (!tier) return false;
  if (parsed.kind === "phase" || parsed.kind === "slip") return true;
  if (tier !== "full") return false;
  if (parsed.kind === "task") return mayOpenTaskFile(c, user, project, parsed.itemId);
  if (parsed.file.startsWith("sales-report-")) return mayOpenSalesReport(c, user, project, key);
  return mayOpenMoneyFile(user, project, parsed.file);
}
