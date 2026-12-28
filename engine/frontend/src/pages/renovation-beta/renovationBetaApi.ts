/* Calls for the Beta project workspace, bundle A (docs/superpowers/plans/2026-10-23-beta-project-workspace.md,
   section 9). Shapes mirror engine/backend/src/routes/renovationBeta.ts. */

import { api } from "../../api/client";
import type { DesignFile, DesignNote, SiteMeasure } from "../projects/renovation/simpleApi";

export const BETA_TRADES = ["carpenter", "electrician", "plumber", "painter", "plaster", "hacking", "aircon", "tiler", "other"] as const;
export type BetaTrade = (typeof BETA_TRADES)[number];

export const REMINDER_KINDS = ["client_approval", "client_answer", "defect", "payment"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export interface BetaReview {
  fileId: number;
  sentOn: string | null;
  resentOn?: string | null;
  dueOn: string | null;
  approvedOn: string | null;
  approvedByName: string | null;
  approvalNote: string | null;
}

export interface BetaDefect {
  id: number;
  phase: string;
  location: string | null;
  description: string | null;
  trade: string | null;
  dueDate: string | null;
  reportedAt: string | null;
  reportedByName: string | null;
  photoKey: string | null;
  afterPhotoKey: string | null;
  fixedAt: string | null;
  closedAt: string | null;
  redoCount: number;
}

export interface BetaInstalment {
  seq: number;
  label: string;
  amountSen: number;
  paidSen: number;
  status: "paid" | "billed" | "not_billed";
  stageCode: string | null;
  trigger: string;
  /** The day the money was recorded on the sales order; null when not received yet. */
  paidOn?: string | null;
  method?: string | null;
  /** Renovation: money recorded for this payment that finance has not confirmed yet (not in paidSen); absent = none. */
  waitingSen?: number;
  stepMoney?: "received" | "recorded";
  /** Renovation: invoiced by AutoCount before go-live; paidBeforeGoLive = paid in full there (chew, 23 Nov 2026). */
  billedBeforeGoLive?: boolean;
  paidBeforeGoLive?: boolean;
}

export type BetaPayments =
  | { state: "hidden" }
  | { state: "none" }
  | { state: "ok"; docNo?: string; contractSen: number; receivedSen: number; instalments: BetaInstalment[] };

export interface BetaSettings { design3dDays: number; design2dDays: number }

export interface BetaWorkspace {
  settings: BetaSettings;
  reviews: BetaReview[];
  defects: BetaDefect[];
  payments: BetaPayments;
}

/** The design records the Overview, Drawings and Site tabs share (GET /design-records). */
export interface DesignRecords { measures: SiteMeasure[]; files: DesignFile[]; notes: DesignNote[] }

export interface NewDefect { location: string | null; description: string; trade: BetaTrade | null; dueDate: string | null; photoKey: string }

const B = "/api/beta";
type Ok = Promise<{ ok: true }>;

export const betaApi = {
  workspace: (projectId: number): Promise<BetaWorkspace> => api.get<BetaWorkspace>(`${B}/projects/${projectId}/workspace`),
  saveSettings: (b: BetaSettings): Ok => api.put<{ ok: true }>(`${B}/settings`, b),
  reportDefect: (projectId: number, b: NewDefect): Promise<{ id: number }> => api.post<{ id: number }>(`${B}/projects/${projectId}/defects`, b),
  defectFixed: (defectId: number, afterPhotoKey: string | null, media: ReadonlyArray<{ key: string; name: string; mime: string; size: number }> = []): Ok =>
    api.post<{ ok: true }>(`${B}/defects/${defectId}/fixed`, afterPhotoKey ? { afterPhotoKey, media } : {}),
  defectRedo: (defectId: number, note: string | null): Ok => api.post<{ ok: true }>(`${B}/defects/${defectId}/redo`, note ? { note } : {}),
  defectClose: (defectId: number): Ok => api.post<{ ok: true }>(`${B}/defects/${defectId}/close`, {}),
  designSent: (fileId: number, b: { sentOn: string }): Ok => api.post<{ ok: true }>(`${B}/design-files/${fileId}/sent`, b),
  designApproval: (fileId: number, b: { approvedOn: string; approvedByName: string; note?: string }): Ok =>
    api.post<{ ok: true }>(`${B}/design-files/${fileId}/approval`, b),
  removeApproval: (fileId: number): Ok => api.del<{ ok: true }>(`${B}/design-files/${fileId}/approval`),
  remind: (projectId: number, b: { kind: ReminderKind; text: string }): Ok => api.post<{ ok: true }>(`${B}/projects/${projectId}/reminders`, b),
};

export type RemarkSource = "remark" | "sent" | "approved" | "amendment" | "request" | "skip" | "days";
export interface DesignRemarkFile { id: number; name: string; sizeBytes: number }
export interface DesignRemark { id: number; source: RemarkSource; body: string; byName: string | null; createdAt: string; files: DesignRemarkFile[] }
export interface AmendmentRequest { id: number; kind: "3d" | "2d"; notedOn: string; note: string; requestedBy: string | null; createdByName: string | null; createdAt: string }

export const designApi = {
  remarks: (projectId: number, kind: "3d" | "2d"): Promise<{ remarks: DesignRemark[] }> =>
    api.get<{ remarks: DesignRemark[] }>(`${B}/projects/${projectId}/design-remarks?kind=${kind}`),
  addRemark: (projectId: number, kind: "3d" | "2d", text: string, files: readonly File[]): Promise<{ id: number }> => {
    const form = new FormData();
    form.set("kind", kind);
    form.set("text", text);
    for (const file of files) form.append("file", file);
    return api.postForm<{ id: number }>(`${B}/projects/${projectId}/design-remarks`, form);
  },
  downloadRemarkFile: (f: DesignRemarkFile): Promise<void> => api.downloadFile(`${B}/design-remark-files/${f.id}`, f.name),
  requests: (projectId: number): Promise<{ requests: AmendmentRequest[] }> =>
    api.get<{ requests: AmendmentRequest[] }>(`${B}/projects/${projectId}/amendment-requests`),
  approveRequest: (requestId: number): Promise<{ ok: true; noteId: number }> =>
    api.post<{ ok: true; noteId: number }>(`${B}/amendment-requests/${requestId}/approve`, {}),
  rejectRequest: (requestId: number, reason: string): Ok => api.post<{ ok: true }>(`${B}/amendment-requests/${requestId}/reject`, { reason }),
  skip: (projectId: number, kind: "3d" | "2d", reason: string): Promise<{ ok: true; skippedOn: string }> =>
    api.post<{ ok: true; skippedOn: string }>(`${B}/projects/${projectId}/design/${kind}/skip`, { reason }),
};
