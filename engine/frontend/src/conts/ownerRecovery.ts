import type { ClaimLine } from "./claimsQueries";

/** The units an owner can pay back on: each unit's lines that are not a maintenance job's (a job's goes to the owner
 *  through the job's Who pays, never here as well; chew, 21 Nov 2026), with their total. */
export function recoveryUnits(lines: ClaimLine[]): Array<[string, { label: string; sen: number }]> {
  const units = new Map<string, { label: string; sen: number }>();
  for (const l of lines) {
    if (!l.unitId || l.maintenanceIssueId) continue;
    const u = units.get(l.unitId) ?? { label: l.targetLabel ?? l.unitId, sen: 0 };
    u.sen += l.amountSen;
    units.set(l.unitId, u);
  }
  return [...units.entries()];
}

export function recoveryOpen(kind: "request" | "claim", status: string): boolean {
  return kind === "request" ? ["SUBMITTED", "PART_PAID", "WITHDRAWN", "REJECTED"].includes(status) : status === "HANDED_IN" || status === "REJECTED";
}
