const RETURNED = new Set(['WITHDRAWN', 'REJECTED']);

export const canResubmit = (q: { status: string; fromBills?: boolean }): boolean => RETURNED.has(q.status) && !q.fromBills;

export const fixOnUtilityBills = (q: { status: string; fromBills?: boolean }): boolean => RETURNED.has(q.status) && !!q.fromBills;

export function lineDraftOf(l: { unitId: string | null; maintenanceIssueId: string | null; projectId: number | null; amountSen: number; description: string | null; subDepartmentId?: string | null }) {
  const where: 'job' | 'unit' | 'project' | 'none' = l.maintenanceIssueId ? 'job' : l.unitId ? 'unit' : l.projectId != null ? 'project' : 'none';
  return { where, unitId: l.unitId ?? '', jobId: l.maintenanceIssueId ?? '', projectId: l.projectId != null ? String(l.projectId) : '', amountSen: l.amountSen, description: l.description ?? '',
    subDepartmentId: l.maintenanceIssueId ? '' : l.subDepartmentId ?? '' };
}

export function reasonNote(q: { status: string; reason: string | null; decidedBy?: string | null }): { text: string; now: boolean } | null {
  if (!q.reason) return null;
  if (q.status === 'REJECTED' || q.status === 'CLOSED') return { text: q.reason, now: true };
  return { text: `Rejected before${q.decidedBy ? ` by ${q.decidedBy}` : ''}: ${q.reason}`, now: false };
}

export const wantedOnAgain = (wantedOn: string | null, today: string): string => (wantedOn && wantedOn >= today ? wantedOn : '');
