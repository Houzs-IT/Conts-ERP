import type { Env } from "../types";
import {
  isVoided,
  readApprovalStatus,
  readNumberDept, readDocType,
  type AnnouncementRow,
  type ApprovalStatus,
} from "../lib/announcementAudience";
import { writeAudit } from "./audit";
import { bumpConfigVersion } from "./configCache";
import { mintDocumentRef, voidDocumentRef } from "./documentRefs";
import { usersHoldingPermission } from "./permissionHolders";
import { postPersonalNotice } from "./personalNotice";

export const APPROVE_PERMISSION = "announcements.approve";
export const ANNOUNCEMENT_ENTITY = "announcement";
export const ANNOUNCEMENT_TYPE_CODE = "ANN";
export const APPROVAL_NOTICE_SOURCE = "announcement_approval";

export class ApprovalError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 409,
  ) {
    super(message);
    this.name = "ApprovalError";
  }
}

export type Actor = { id: number | null; email?: string | null; name?: string | null };

function titleOf(row: AnnouncementRow): string {
  return String(row.title).trim() || "(untitled)";
}
function actorLabel(actor: Actor): string {
  return String(actor.name ?? "").trim() || String(actor.email ?? "").trim() || "A manager";
}
export function submitterOf(row: AnnouncementRow): number | null {
  const v = row.submittedBy ?? row.submitted_by ?? row.createdBy ?? row.created_by ?? null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function setStatus(
  env: Env,
  id: string,
  next: ApprovalStatus,
  fields: Record<string, string | number | null>,
  nowIso: string,
): Promise<void> {
  const keys = Object.keys(fields);
  const sets = ["approval_status = ?", ...keys.map((k) => `${k} = ?`), "updated_at = ?"];
  const binds: Array<string | number | null> = [next, ...keys.map((k) => fields[k]), nowIso, id];
  // company-scope: keyed by the announcement's primary key; the caller already resolved the row within its company scope.
  await env.DB.prepare(`UPDATE announcements SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...binds)
    .run();
}

export async function notifyApprovers(env: Env, row: AnnouncementRow, actor: Actor): Promise<number[]> {
  let ids: number[] = [];
  try {
    ids = await usersHoldingPermission(env, APPROVE_PERMISSION);
  } catch (e) {
    console.warn("[announcementApproval] approver lookup failed", e instanceof Error ? e.message : e);
    return [];
  }
  const targets = ids.filter((id) => id !== actor.id);
  if (targets.length === 0) return [];
  const title = titleOf(row);
  await postPersonalNotice(env, {
    userIds: targets,
    category: "GENERAL",
    title: `Approval needed: ${title}`,
    body: `${actorLabel(actor)} submitted "${title}" for approval. Open Announcements → Manage → Pending approval to approve or reject it.`,
    source: APPROVAL_NOTICE_SOURCE,
    expiresDays: 14,
  });
  return targets;
}

export async function recordSubmission(env: Env, row: AnnouncementRow, actor: Actor): Promise<number[]> {
  await writeAudit(env, {
    action: "announcement.submit",
    entityType: ANNOUNCEMENT_ENTITY,
    entityId: String(row.id),
    summary: `Submitted "${titleOf(row)}" for approval`,
    actorId: actor.id,
    actorEmail: actor.email ?? null,
  });
  return notifyApprovers(env, row, actor);
}

export async function submitForApproval(
  env: Env,
  row: AnnouncementRow,
  actor: Actor,
  now = Date.now(),
): Promise<{ status: ApprovalStatus; notified: number[]; changed: boolean }> {
  const current = readApprovalStatus(row);
  if (current === "PENDING_APPROVAL") return { status: current, notified: [], changed: false };
  if (current === "APPROVED") {
    throw new ApprovalError("This announcement is already approved and live.", 409);
  }
  const nowIso = new Date(now).toISOString();
  await setStatus(
    env,
    String(row.id),
    "PENDING_APPROVAL",
    {
      submitted_by: actor.id,
      submitted_at: nowIso,
      reviewed_by: null,
      reviewed_at: null,
      reject_reason: null,
    },
    nowIso,
  );
  const notified = await recordSubmission(env, row, actor);
  return { status: "PENDING_APPROVAL", notified, changed: true };
}

type DeptRow = { department_id?: number | null; departmentId?: number | null; dept_name?: string | null; deptName?: string | null; code?: string | null };

async function submitterDeptCode(env: Env, userId: number | null): Promise<{ code: string | null; deptName: string | null; hasDept: boolean }> {
  if (userId == null) return { code: null, deptName: null, hasDept: false };
  // company-scope: one user row by primary key (the submitter), joined to the global departments table.
  const row = await env.DB.prepare(
    `SELECT u.department_id AS department_id, d.name AS dept_name, d.code AS code
       FROM users u LEFT JOIN departments d ON d.id = u.department_id
      WHERE u.id = ?`,
  )
    .bind(userId)
    .first<DeptRow>();
  const deptId = row?.departmentId ?? row?.department_id ?? null;
  const code = String(row?.code ?? "").trim().toUpperCase() || null;
  return { code, deptName: row?.deptName ?? row?.dept_name ?? null, hasDept: deptId != null };
}

async function numberingDeptCode(env: Env, row: AnnouncementRow, submitter: number | null): Promise<{ code: string | null; deptName: string | null; hasDept: boolean }> {
  const chosen = readNumberDept(row);
  if (chosen == null) return submitterDeptCode(env, submitter);
  // company-scope: departments are global master data, one row by primary key.
  const d = await env.DB.prepare("SELECT name, code FROM departments WHERE id = ?").bind(chosen).first<{ name?: string | null; code?: string | null }>();
  if (!d) return { code: null, deptName: null, hasDept: false };
  return { code: String(d.code ?? "").trim().toUpperCase() || null, deptName: d.name ?? null, hasDept: true };
}

export async function resolveNumberDept(env: Env, raw: unknown): Promise<{ id: number | null } | { error: string }> {
  if (raw == null || raw === "") return { id: null };
  const id = Number(raw);
  if (!Number.isFinite(id) || id <= 0) return { error: "numberDeptId must be a department id." };
  // company-scope: departments are global master data, one row by primary key.
  const d = await env.DB.prepare("SELECT name, code FROM departments WHERE id = ?").bind(id).first<{ name?: string | null; code?: string | null }>();
  if (!d) return { error: "That department does not exist." };
  if (!String(d.code ?? "").trim()) {
    return { error: `Department "${d.name ?? "?"}" has no code yet, so a notice cannot be numbered under it. Set one under Team → Departments.` };
  }
  return { id };
}

export async function approveAnnouncement(
  env: Env,
  row: AnnouncementRow,
  actor: Actor,
  now = Date.now(),
): Promise<{ refNo: string }> {
  const current = readApprovalStatus(row);
  if (current === "APPROVED") throw new ApprovalError("This announcement is already approved.", 409);
  if (current !== "PENDING_APPROVAL") {
    throw new ApprovalError("Only an announcement that is pending approval can be approved. Submit it first.", 409);
  }
  const submitter = submitterOf(row);
  const dept = await numberingDeptCode(env, row, submitter);
  if (!dept.hasDept) {
    throw new ApprovalError(
      "The submitter has no department (and none was chosen), so this notice cannot be numbered. Assign them a department under Team → Members, then approve again.",
      409,
    );
  }
  if (!dept.code) {
    throw new ApprovalError(
      `Department "${dept.deptName ?? "?"}" has no code yet, so this notice cannot be numbered. Set one under Team → Departments, then approve again.`,
      409,
    );
  }
  const ref = await mintDocumentRef(env, {
    deptCode: dept.code,
    typeCode: readDocType(row),
    entityType: ANNOUNCEMENT_ENTITY,
    entityId: String(row.id),
    createdBy: actor.id,
    now,
  });
  const nowIso = new Date(now).toISOString();
  await setStatus(
    env,
    String(row.id),
    "APPROVED",
    { reviewed_by: actor.id, reviewed_at: nowIso, reject_reason: null, ref_no: ref.refNo },
    nowIso,
  );
  await bumpConfigVersion(env, "banner");
  const title = titleOf(row);
  await writeAudit(env, {
    action: "announcement.approve",
    entityType: ANNOUNCEMENT_ENTITY,
    entityId: String(row.id),
    summary: `Approved "${title}" as ${ref.refNo}`,
    meta: { refNo: ref.refNo, submittedBy: submitter },
    actorId: actor.id,
    actorEmail: actor.email ?? null,
  });
  if (submitter != null && submitter !== actor.id) {
    await postPersonalNotice(env, {
      userIds: [submitter],
      category: "GENERAL",
      title: `Approved: ${title}`,
      body: `${actorLabel(actor)} approved "${title}" as ${ref.refNo}. It is now live for its audience.`,
      source: APPROVAL_NOTICE_SOURCE,
      expiresDays: 14,
    });
  }
  return { refNo: ref.refNo };
}

export async function voidAnnouncement(
  env: Env,
  row: AnnouncementRow,
  actor: Actor,
  reason: string,
  now = Date.now(),
): Promise<{ reason: string; already: boolean }> {
  const text = String(reason).trim();
  if (!text) throw new ApprovalError("A reason is required to void an announcement.", 400);
  if (text.length > 1000) throw new ApprovalError("Reason too long (1000 max).", 400);
  if (isVoided(row)) return { reason: String(row.voidReason ?? row.void_reason ?? text), already: true };
  if (readApprovalStatus(row) === "DRAFT") {
    throw new ApprovalError("A draft is discarded, not voided — delete it instead.", 409);
  }
  const nowIso = new Date(now).toISOString();
  const refNo = row.refNo ?? row.ref_no ?? null;
  if (refNo) await voidDocumentRef(env, refNo, actor.id, text, now);
  // company-scope: keyed by the announcement's primary key; the caller already resolved the row within its company scope.
  await env.DB.prepare(
    "UPDATE announcements SET voided_by = ?, voided_at = ?, void_reason = ?, updated_at = ? WHERE id = ?",
  )
    .bind(actor.id, nowIso, text, nowIso, String(row.id))
    .run();
  await bumpConfigVersion(env, "banner");
  const title = titleOf(row);
  await writeAudit(env, {
    action: "announcement.void",
    entityType: ANNOUNCEMENT_ENTITY,
    entityId: String(row.id),
    summary: `Voided "${title}"${refNo ? ` (${refNo})` : ""}: ${text}`,
    meta: { reason: text, refNo, approvalStatus: readApprovalStatus(row) },
    actorId: actor.id,
    actorEmail: actor.email ?? null,
  });
  const submitter = submitterOf(row);
  if (submitter != null && submitter !== actor.id) {
    await postPersonalNotice(env, {
      userIds: [submitter],
      category: "WARNING",
      title: `Voided: ${title}`,
      body: `${actorLabel(actor)} voided "${title}"${refNo ? ` (${refNo})` : ""}: ${text}`,
      source: APPROVAL_NOTICE_SOURCE,
      expiresDays: 14,
    });
  }
  return { reason: text, already: false };
}

export async function rejectAnnouncement(
  env: Env,
  row: AnnouncementRow,
  actor: Actor,
  reason: string,
  now = Date.now(),
): Promise<{ reason: string }> {
  const text = String(reason).trim();
  if (!text) throw new ApprovalError("A reason is required to reject an announcement.", 400);
  if (text.length > 1000) throw new ApprovalError("Reason too long (1000 max).", 400);
  const current = readApprovalStatus(row);
  if (current !== "PENDING_APPROVAL") {
    throw new ApprovalError("Only an announcement that is pending approval can be rejected.", 409);
  }
  const nowIso = new Date(now).toISOString();
  await setStatus(
    env,
    String(row.id),
    "REJECTED",
    { reviewed_by: actor.id, reviewed_at: nowIso, reject_reason: text },
    nowIso,
  );
  const title = titleOf(row);
  const submitter = submitterOf(row);
  await writeAudit(env, {
    action: "announcement.reject",
    entityType: ANNOUNCEMENT_ENTITY,
    entityId: String(row.id),
    summary: `Rejected "${title}": ${text}`,
    meta: { reason: text, submittedBy: submitter },
    actorId: actor.id,
    actorEmail: actor.email ?? null,
  });
  if (submitter != null && submitter !== actor.id) {
    await postPersonalNotice(env, {
      userIds: [submitter],
      category: "WARNING",
      title: `Rejected: ${title}`,
      body: `${actorLabel(actor)} rejected "${title}": ${text} Edit it and submit it again.`,
      source: APPROVAL_NOTICE_SOURCE,
      expiresDays: 14,
    });
  }
  return { reason: text };
}
