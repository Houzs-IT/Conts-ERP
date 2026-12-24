export interface SupplierReturn {
  id: number;
  round_no: number;
  ref_no?: string | null;
  pickup_at: string | null;
  returned_at: string | null;
  qc_result: string | null;
  creditor_code: string | null;
  creditor_name?: string | null;
  reason: string | null;
  note: string | null;
  created_by_name?: string | null;
  created_at?: string | null;
  archived_at?: string | null;
}

export function roundCount(rows: readonly { archived_at?: string | null }[]): number {
  return rows.filter((r) => !r.archived_at).length;
}

export function currentRound<
  T extends { round_no: number; archived_at?: string | null },
>(rows: readonly T[]): T | null {
  const live = rows.filter((r) => !r.archived_at);
  if (!live.length) return null;
  return live.reduce((a, b) => (b.round_no > a.round_no ? b : a));
}

export function nextRoundNo(rows: readonly { round_no: number }[]): number {
  return rows.reduce((m, r) => Math.max(m, r.round_no), 0) + 1;
}

export function roundLabel(roundNo: number): string {
  return `Return to Supplier #${roundNo}`;
}

export function returnNotePath(caseId: number, roundId: number): string {
  return `/api/assr-print/${caseId}?variant=supplier&round=${roundId}`;
}

export const QC_RESULTS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "pass", label: "Pass" },
  { value: "fail", label: "Fail" },
  { value: "na", label: "N/A" },
];

export function qcResultLabel(v: string | null | undefined): string {
  return QC_RESULTS.find((o) => o.value === v)?.label ?? (v || "—");
}
