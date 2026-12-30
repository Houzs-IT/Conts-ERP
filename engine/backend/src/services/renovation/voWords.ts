/* A project's VOs in two words (owner, 26 Dec 2026; walk W2-14: one project's VOs read "1 open", "VO 2 of 3 approved",
   "2 in force", "1 pending" and "draft" across the project list, the Overview and the VO tab). A VO is approved, or a
   draft until it is; a cancelled, rejected or withdrawn one is closed and left out of the count. One status map and one
   tally for the VO tab (betaVoPo.ts) and for the project list and Overview (load.ts loadVoCounts), so their counts agree.
   The bucket "pending" is the draft one; its name stays as the VO answer sends it. */

export type VoBucket = "pending" | "approved" | "closed";

const AMENDMENT_STATUS: Readonly<Record<string, [string, VoBucket]>> = {
  REQUESTED: ["Requested", "pending"],
  SUPPLIER_PENDING: ["Waiting for supplier", "pending"],
  /* Conts (owner, 24 Oct 2026): a sales order VO has no approval step; it is recorded and applied in one go. */
  SO_APPROVED: ["Recorded", "approved"],
  PO_APPROVED: ["Recorded", "approved"],
  SENT: ["Recorded", "approved"],
  REJECTED: ["Rejected", "closed"],
};

export function amendmentStatus(status: string | null | undefined, resolution: string | null): [string, VoBucket] {
  const s = String(status ?? "").toUpperCase();
  if (s === "REJECTED" && /withdr/i.test(String(resolution ?? ""))) return ["Withdrawn", "closed"];
  return AMENDMENT_STATUS[s] ?? [s ? s.charAt(0) + s.slice(1).toLowerCase() : "Requested", "pending"];
}

const RENO_STATUS: Readonly<Record<string, [string, VoBucket]>> = {
  DRAFT: ["Draft", "pending"],
  SENT: ["Sent to client", "pending"],
  APPROVED: ["Approved", "approved"],
  CANCELLED: ["Cancelled", "closed"],
};

export function renoVoStatus(status: string | null | undefined): [string, VoBucket] {
  return RENO_STATUS[String(status ?? "").toUpperCase()] ?? ["Draft", "pending"];
}

/** count = approved + draft: the VOs that stand. */
export interface VoTally { count: number; approved: number; draft: number; closed: number }

export function voTally(buckets: Iterable<VoBucket>): VoTally {
  const t: VoTally = { count: 0, approved: 0, draft: 0, closed: 0 };
  for (const b of buckets) {
    if (b === "closed") { t.closed += 1; continue; }
    t.count += 1;
    if (b === "approved") t.approved += 1; else t.draft += 1;
  }
  return t;
}
