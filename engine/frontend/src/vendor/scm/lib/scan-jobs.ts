export type ScanJob = {
  id: string;
  status: string;
  soDocNo: string | null;
  linkedDocNo: string | null;
  error: string | null;
  duplicateOf: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};
export type ScanJobsResp = { success?: boolean; data?: { jobs?: Array<Record<string, unknown>> } };

export function normalizeJobs(resp: ScanJobsResp | undefined): ScanJob[] {
  const raw = resp?.data?.jobs ?? [];
  return raw
    .map((j) => ({
      id: String(j.id ?? ""),
      status: String(j.status ?? ""),
      soDocNo: (j.soDocNo ?? j.so_doc_no ?? null) as string | null,
      linkedDocNo: (j.linkedDocNo ?? j.linked_doc_no ?? j.soDocNo ?? j.so_doc_no ?? null) as string | null,
      error: (j.error ?? null) as string | null,
      duplicateOf: (j.duplicateOf ?? j.duplicate_of ?? null) as string | null,
      createdAt: (j.createdAt ?? j.created_at ?? null) as string | null,
      updatedAt: (j.updatedAt ?? j.updated_at ?? null) as string | null,
    }))
    .filter((j) => j.id !== "");
}

export const jobTs = (s: string | null): number => {
  const t = s ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? 0 : t;
};
export const isTodayTs = (t: number): boolean => {
  if (t === 0) return false;
  const d = new Date(t);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
};
export const hhmm = (t: number): string => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
export const isActiveJob = (j: ScanJob): boolean => j.status === "queued" || j.status === "running";

/* ── The known-reps list, shared for the same reason as the jobs poll ────────
   The salesperson sent with a scan is the OCR LEARNING KEY: the backend loads
   that rep's distilled rules and few-shot examples to read the slip
   (`loadPromptInjections(svc, job.salesperson)`), files the resulting sample
   under that name, and filters the Recent-scans list by it. Desktop's modal
   defaults it to whoever is signed in and keeps it EDITABLE against this list,
   "for the occasional someone-else slip"; mobile had a `const` off the signed-in
   user, so an office person working through a stack of colleagues' slips read
   every one of them against their OWN handwriting rules. The endpoint is named
   ONCE here so the two surfaces cannot offer different lists.

   NOT the SO's own salesperson_id: that is stamped server-side from the authed
   caller (`resolveScanUploaderStaffId`) and is not caller-trusted. */
export const SCAN_SALESPEOPLE_PATH = "/scan-so/salespeople";
export type ScanSalespeopleResp = { data?: { salespeople?: unknown } };

export function normalizeScanSalespeople(resp: unknown): string[] {
  const raw = (resp as ScanSalespeopleResp | undefined)?.data?.salespeople;
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v !== "");
}
