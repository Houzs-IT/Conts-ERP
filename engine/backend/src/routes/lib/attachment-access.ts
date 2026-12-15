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
//      helper / storekeeper crew rule on top, or crewed on it (the phase-photo
//      rule). Ledger receipts and payment proof also need the money the
//      project page itself would show this person.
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
import { financeHiddenForUser, getPmsAccess } from "../../services/pmsAccess";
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

/** May this caller open project `p` at all: the project page's rule, plus the crew rule. */
async function mayOpenProject(c: AccessCtx, user: AuthUser, p: ProjectRow): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a hand-built user (tests, scripts) has no Set; same fallback as requirePermission
  const granted = user.permissions_set ?? user.permissions;
  if (hasPermission(granted, "*")) return true;
  const crewed = async () => (await getUserPhasesOnProject(c.env, p.id, user.id, user.name)).length > 0;
  // Helpers and storekeepers open only the events they are crewed on (GET /:id's rule).
  if (isCrewScopedUser(user)) return crewed();
  if (
    hasPermission(granted, "projects.read") ||
    hasPermission(granted, "projects.write") ||
    meetsLevel(level(user, "projects.list"), "partial")
  ) {
    return true;
  }
  // GET /:id/phase-photos lets a crew member without project access see the event they work on.
  return crewed();
}

/** Money files: what the project page itself strips for this person stays stripped here. */
function mayOpenMoneyFile(user: AuthUser, p: ProjectRow, file: string): boolean {
  if (file.startsWith("ledger-")) {
    // The P&L ledger page (requirePageAccess("projects.finances")) shows these receipts too.
    return !financeHiddenForUser(user) || meetsLevel(level(user, "projects.finances"), "partial");
  }
  if (file.startsWith("payment-")) {
    // GET /:id blanks payment_proof_r2_key for a position without the PAYMENT section.
    return user.position_id == null || getPmsAccess(user, p).canPayment;
  }
  return true;
}

/**
 * May the signed-in caller stream `key`? False for every key outside the allowlist, every key whose project is not
 * in the caller's active company, and every key whose project (or money file) the caller may not open.
 */
export async function mayStreamAttachment(c: AccessCtx, key: string): Promise<boolean> {
  const user = c.get("user") as AuthUser | undefined;
  if (!user) return false;
  const parsed = parseAttachmentKey(key);
  if (!parsed) return false;
  const project = await projectFor(c, key, parsed);
  if (!project) return false;
  if (!(await mayOpenProject(c, user, project))) return false;
  return parsed.kind === "project" ? mayOpenMoneyFile(user, project, parsed.file) : true;
}
