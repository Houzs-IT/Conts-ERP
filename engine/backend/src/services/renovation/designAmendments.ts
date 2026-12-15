import type { Db, DbStmt } from "./load";
import { designTrack, type DesignKind, type StageFile, type StageNote } from "./stageRules";

const MYT = "Asia/Kuala_Lumpur";

export async function amendmentState(db: Db, projectId: number, kind: DesignKind): Promise<{ open: number; total: number }> {
  const [files, notes] = await Promise.all([
    db.prepare(
      `SELECT id::int AS id, kind, version::int AS version, coalesce(submitted_on, (uploaded_at AT TIME ZONE '${MYT}')::date)::text AS "submittedOn"
         FROM project_design_files WHERE project_id = ? AND kind = ?`,
    ).bind(projectId, kind).all<StageFile>(),
    db.prepare(
      `SELECT id::int AS id, kind, noted_on::text AS "notedOn", (closed_at AT TIME ZONE '${MYT}')::date::text AS "closedOn"
         FROM project_design_notes WHERE project_id = ? AND kind = ?`,
    ).bind(projectId, kind).all<StageNote>(),
  ]);
  const noteRows = notes.results ?? [];
  const track = designTrack({ files: files.results ?? [], notes: noteRows, reviews: [] }, kind);
  return { open: track.openNotes, total: noteRows.length };
}

export type RemarkSource = "remark" | "sent" | "approved" | "amendment" | "request" | "skip" | "days";

export function remarkStmt(db: Db, projectId: number, companyId: number, kind: string, source: RemarkSource, body: string, userId: number): DbStmt {
  return db.prepare(`INSERT INTO project_design_remarks (project_id, company_id, kind, source, body, created_by) VALUES (?, ?, ?, ?, ?, ?) RETURNING id::int AS id`)
    .bind(projectId, companyId, kind, source, body.slice(0, REMARK_TEXT_MAX), userId);
}

export const FREE_AMENDMENTS_PER_STAGE = 3;
export const REMARK_TEXT_MAX = 2000;
export const REASON_MAX = 500;
export const REMARK_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const REMARK_FILES_MAX = 4;
export const DESIGN_OVERRIDE_PERMISSION = "projects.design.override";

type Refusal<T> = { ok: true; value: T } | { ok: false; error: string; message: string };

const no = (error: string, message: string): { ok: false; error: string; message: string } => ({ ok: false, error, message });

export function designKindOf(x: unknown): DesignKind | null {
  const kind = String(x ?? "").toLowerCase();
  return kind === "3d" || kind === "2d" ? kind : null;
}

export function amendmentNeedsApproval(openAmendments: number, amendmentsSoFar: number): boolean {
  return openAmendments > 0 || amendmentsSoFar >= FREE_AMENDMENTS_PER_STAGE;
}

export const AMENDMENT_DAYS_MAX = 60;

export function cleanAmendmentDays(x: unknown): Refusal<number | null> {
  if (x == null || x === "") return { ok: true, value: null };
  if (typeof x !== "number" || !Number.isInteger(x) || x < 1 || x > AMENDMENT_DAYS_MAX) return no("days_invalid", `Give whole days from 1 to ${AMENDMENT_DAYS_MAX}.`);
  return { ok: true, value: x };
}

export function cleanReason(x: unknown): Refusal<string> {
  const reason = typeof x === "string" ? x.trim() : "";
  if (!reason) return no("reason_required", "Give the reason.");
  if (reason.length > REASON_MAX) return no("reason_too_long", `Keep the reason to ${REASON_MAX} characters.`);
  return { ok: true, value: reason };
}

export interface RemarkFileIn { name: string; type: string; size: number }

export function cleanRemark(text: unknown, files: readonly RemarkFileIn[]): Refusal<{ body: string }> {
  const typed = typeof text === "string" ? text.trim() : "";
  if (typed.length > REMARK_TEXT_MAX) return no("remark_too_long", `Keep the remark to ${REMARK_TEXT_MAX} characters.`);
  if (files.length > REMARK_FILES_MAX) return no("too_many_files", `Attach up to ${REMARK_FILES_MAX} PDFs.`);
  for (const file of files) {
    if (file.type !== "application/pdf") return no("unsupported_type", `${file.name} is not a PDF.`);
    if (file.size <= 0) return no("empty", `${file.name} is empty.`);
    if (file.size > REMARK_FILE_MAX_BYTES) return no("too_large", `${file.name} is over 20 MB.`);
  }
  if (!typed && files.length === 0) return no("remark_required", "Write a remark or attach a PDF.");
  const body = typed || `Attached ${files.map((file) => file.name).join(", ")}`.slice(0, REMARK_TEXT_MAX);
  return { ok: true, value: { body } };
}

export function remarkFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\r\n]+/g, " ").trim().slice(0, 200) || "remark.pdf";
}
