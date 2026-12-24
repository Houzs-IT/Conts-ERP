import { authedFetch } from "./authed-fetch";

export type PiScanJob = {
  id: string;
  status: string;
  linkedDocNo: string | null;
  error: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

export type PiScanJobsResp = { success?: boolean; data?: { jobs?: Array<Record<string, unknown>> } };

export function normalizePiJobs(resp: PiScanJobsResp | undefined): PiScanJob[] {
  const raw = resp?.data?.jobs ?? [];
  return raw
    .map((j) => ({
      id: String(j.id ?? ""),
      status: String(j.status ?? ""),
      linkedDocNo: (j.linkedDocNo ?? j.linked_doc_no ?? null) as string | null,
      error: (j.error ?? null) as string | null,
      createdAt: (j.createdAt ?? j.created_at ?? null) as string | null,
      updatedAt: (j.updatedAt ?? j.updated_at ?? null) as string | null,
    }))
    .filter((j) => j.id !== "");
}

export const piJobTs = (s: string | null): number => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? 0 : t;
};
export const isPiTodayTs = (t: number): boolean => {
  if (t === 0) return false;
  const d = new Date(t);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
};
export const piHhmm = (t: number): string => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
export const isActivePiJob = (j: PiScanJob): boolean => j.status === "queued" || j.status === "running";

export async function enqueuePiScan(files: File[]): Promise<{ job_id: string; status: string }> {
  const form = new FormData();
  for (const f of files) form.append("file", f);
  return authedFetch<{ job_id: string; status: string }>("/scan-pi/enqueue", { method: "POST", body: form });
}

export async function fetchPiScanJobs(): Promise<PiScanJob[]> {
  const resp = await authedFetch<PiScanJobsResp>("/scan-pi/jobs");
  return normalizePiJobs(resp);
}

export async function clearFailedPiScans(): Promise<void> {
  await authedFetch("/scan-pi/jobs/clear-failed", { method: "POST" });
}
