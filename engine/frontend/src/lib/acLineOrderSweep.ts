import { api } from "../api/client";
import { useQuery } from "../hooks/useQuery";

export interface AcSweepRow {
  docNo: string;
  verdict: string;
  bookLines: number | null;
  erpLines: number | null;
}

export interface AcLineOrderSweepResponse {
  ok: boolean;
  docType: string;
  bookDocuments: number;
  bookTruncated: boolean;
  total: number;
  byVerdict: Record<string, number>;
  failing: AcSweepRow[];
}

export const AC_SWEEP_TITLE = "Do the account book's lines still match ours?";
export const AC_SWEEP_BLURB =
  "Reads the live account book and compares every document's lines with the ERP's. "
  + "Read-only — it names the documents to look at, and changes nothing.";
export const AC_SWEEP_RUN = "Run the sweep";
export const AC_SWEEP_BUSY = "Reading the account book…";

export async function runAcLineOrderSweep(): Promise<AcLineOrderSweepResponse> {
  return api.post<AcLineOrderSweepResponse>("/api/scm/autocount-outbox/line-order-sweep", {});
}

export function useAcLineOrderSweep(enabled: boolean) {
  return useQuery<AcLineOrderSweepResponse>(
    "/api/scm/autocount-outbox/line-order-sweep",
    runAcLineOrderSweep,
    [enabled],
    { enabled },
  );
}

export function acSweepHeadline(r: AcLineOrderSweepResponse | undefined): string {
  if (!r) return "";
  if (r.bookTruncated) {
    return `PARTIAL — the account book read hit its page limit, so only ${r.total} document(s) `
      + "were compared. Treat the count below as a floor, not a total.";
  }
  const bad = r.failing.length;
  if (!bad) return `All ${r.total} document(s) compared, and every one's lines match the ERP.`;
  return `${r.total} document(s) compared. ${bad} need looking at.`;
}
