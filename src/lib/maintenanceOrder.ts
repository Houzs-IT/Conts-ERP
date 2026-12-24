export type JobType = 'urgent' | 'pass_key' | 'normal';

export interface OrderFacts {
  state: string; urgency: string; jobType?: JobType | null; dueOn?: string | null; reportedAt: string;
  ownerApprovalRequired: boolean; ownerApprovedAt: string | null; chargeTo: string;
  endedAt: string | null; supportRequestedAt?: string | null;
  vendorName?: string | null; assigneeKind?: 'in_house' | 'contractor' | null;
  officeReason?: string | null; contractorOnly?: boolean;
}

export const JOB_ORDER: Record<JobType, number> = { urgent: 0, pass_key: 1, normal: 2 };

export const typeOf = (i: Pick<OrderFacts, 'jobType' | 'urgency'>): JobType => i.jobType ?? (i.urgency === 'urgent' ? 'urgent' : 'normal');
export const isUrgent = (i: Pick<OrderFacts, 'jobType' | 'urgency'>): boolean => typeOf(i) === 'urgent' || i.urgency === 'urgent';
export const isOffDayPassKey = (i: OrderFacts, tomorrow: string): boolean => typeOf(i) === 'pass_key' && !!i.dueOn && i.dueOn > tomorrow && !isUrgent(i);
export const needsSupport = (i: OrderFacts): boolean => i.state !== 'resolved' && !i.endedAt && !!i.supportRequestedAt;
export const awaitingOwner = (i: OrderFacts) => i.state !== 'resolved' && i.ownerApprovalRequired && !i.ownerApprovedAt && i.chargeTo === 'owner';

export type WaitingReason = 'damage_report' | 'need_outsource' | 'hand_over' | 'contractor';
export const waitingFor = (i: OrderFacts): WaitingReason | null =>
  i.state === 'resolved' ? null
    : i.officeReason ? i.officeReason as WaitingReason
    : i.contractorOnly && !i.vendorName?.trim() ? 'contractor' : null;
/** A contractor job (stage 4 of the task flow, chew 10 Dec 2026): a contractor is named, or nobody is and it waits for
 *  one (a kind only a contractor does, or a technician's Need outsource). What we pay the contractor, the quote and who
 *  pays on it are management's. The server keeps the same rule (isContractorJob in functions/_lib/maintenance.ts). */
export const isContractorJob = (i: OrderFacts): boolean =>
  i.vendorName?.trim() ? i.assigneeKind === 'contractor' : i.officeReason === 'need_outsource' || !!i.contractorOnly;

export const onOfficeTab = (i: OrderFacts): boolean => !!waitingFor(i) || needsSupport(i);

export const onOpenTab = (i: OrderFacts, tomorrow: string): boolean => i.state !== 'resolved' && !awaitingOwner(i) && !isOffDayPassKey(i, tomorrow) && !waitingFor(i);

export const openOrder = (a: OrderFacts, b: OrderFacts): number =>
  JOB_ORDER[typeOf(a)] - JOB_ORDER[typeOf(b)] || (a.dueOn ?? a.reportedAt.slice(0, 10)).localeCompare(b.dueOn ?? b.reportedAt.slice(0, 10)) || a.reportedAt.localeCompare(b.reportedAt);
