import { api } from "../api/client";
import type {
  AcDocGroup,
  AcFilterState,
  AcOutboxResponse,
  AcRequeueNote,
} from "./autocountOutbox";

export interface AcArchiveResult {
  archived?: boolean;
  restored?: boolean;
  code: string;
  message: string;
  doc_type?: string;
  doc_no?: string;
  rows: number;
  blocked: number;
}

export async function archiveAcOutboxDoc(
  docType: string,
  docNo: string,
): Promise<AcArchiveResult> {
  return api.post<AcArchiveResult>("/api/scm/autocount-outbox/archive", {
    doc_type: docType,
    doc_no: docNo,
  });
}

export async function restoreAcOutboxDoc(
  docType: string,
  docNo: string,
): Promise<AcArchiveResult> {
  return api.post<AcArchiveResult>("/api/scm/autocount-outbox/restore", {
    doc_type: docType,
    doc_no: docNo,
  });
}

export const acShelfDone = (r: AcArchiveResult): boolean =>
  r.archived === true || r.restored === true;

export function acShelfNote(r: AcArchiveResult): AcRequeueNote {
  return {
    tone: acShelfDone(r) ? "good" : "wait",
    text: r.message,
    todo: null,
    quote: null,
    quoteTechnical: null,
    ancestors: [],
    clearsReason: false,
  };
}

export function acShelfFailedNote(text: string, e: unknown): AcRequeueNote {
  return {
    tone: "bad",
    text,
    todo: null,
    quote: e instanceof Error ? e.message : String(e),
    quoteTechnical: null,
    ancestors: [],
    clearsReason: false,
  };
}

export const AC_ARCHIVE_LABEL = "Clear";
export const AC_ARCHIVE_BUSY_LABEL = "Clearing";
export const AC_RESTORE_LABEL = "Put back";
export const AC_RESTORE_BUSY_LABEL = "Restoring";

export const AC_ARCHIVE_FAILED_LINE = "Nothing was cleared — the request never got through.";
export const AC_RESTORE_FAILED_LINE = "Nothing was put back — the request never got through.";

export const AC_ARCHIVED_TAB_NOTE =
  "Documents somebody has finished with. Everything they did is still recorded — "
  + "nothing here was deleted, and Put back returns any of them to the list.";

export function acDocCanArchive(group: AcDocGroup): boolean {
  if (group.current.archived_at !== null) return false;
  return group.sends.every((r) => r.state !== "pending" && !r.needs_attention);
}

export function acDocCanRestore(group: AcDocGroup): boolean {
  return group.current.archived_at !== null;
}

export function acListTotal(d: AcOutboxResponse, state: AcFilterState): number {
  return state === "archived" ? d.counts.archived : d.counts.total;
}
