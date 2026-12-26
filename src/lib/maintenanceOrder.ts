/** Which maintenance jobs the To work on tab shows and in what order: one copy for the screen (MaintenancePage) and for the
 *  server's first page of it (functions/api/maintenance/issues.ts ?view=open), so the first rows shown are the rows
 *  the full list puts first. */

export type JobType = 'urgent' | 'pass_key' | 'normal';

/** The fields these rules read; the screen's Issue and the API's row both have them. */
export interface OrderFacts {
  state: string; urgency: string; jobType?: JobType | null; dueOn?: string | null; reportedAt: string;
  ownerApprovalRequired: boolean; ownerApprovedAt: string | null; chargeTo: string;
  endedAt: string | null; supportRequestedAt?: string | null;
  /** Who does it (a technician's or contractor's name); empty = nobody yet. And which of the two. */
  vendorName?: string | null; assigneeKind?: 'in_house' | 'contractor' | null;
  /** Why it waits for the office (migration 0462), and whether only a contractor does it (a kind like Pest control). */
  officeReason?: string | null; contractorOnly?: boolean;
}

export const JOB_ORDER: Record<JobType, number> = { urgent: 0, pass_key: 1, normal: 2 };

/** Open means not done (owner, 26 Dec 2026): a job awaiting its owner's approval, waiting for the office, or a pass key
 *  for a later day is open too, as a part of it. The Dashboard, the Maintenance header and the unit page all count open
 *  jobs by this one rule; OPEN_JOB_SQL is the same rule for the server's counts. */
export const isOpenJob = (i: Pick<OrderFacts, 'state'>): boolean => i.state !== 'resolved';
export const OPEN_JOB_SQL = (m: string): string => `${m}.state != 'resolved'`;

export const typeOf = (i: Pick<OrderFacts, 'jobType' | 'urgency'>): JobType => i.jobType ?? (i.urgency === 'urgent' ? 'urgent' : 'normal');
export const isUrgent = (i: Pick<OrderFacts, 'jobType' | 'urgency'>): boolean => typeOf(i) === 'urgent' || i.urgency === 'urgent';
/** A pass key handover for a day after tomorrow (and not urgent) waits under History until it is near. */
export const isOffDayPassKey = (i: OrderFacts, tomorrow: string): boolean => typeOf(i) === 'pass_key' && !!i.dueOn && i.dueOn > tomorrow && !isUrgent(i);
export const needsSupport = (i: OrderFacts): boolean => i.state !== 'resolved' && !i.endedAt && !!i.supportRequestedAt;
export const awaitingOwner = (i: OrderFacts) => i.state !== 'resolved' && i.ownerApprovalRequired && !i.ownerApprovedAt && i.chargeTo === 'owner';

/** Why a job waits for the office before anyone works on it (step 3 of the task flow, 9 Dec 2026): a report the office
 *  has not sorted yet - damage from a clean, and later a technician's Need outsource or Hand to office (0462) - or a
 *  job only a contractor does with none named. Null when it does not wait. */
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

/** The Waiting for office tab, and the menu's count (officeWaitingSql in functions/_lib/maintenance.ts): those, and a
 *  technician asking for support. */
export const onOfficeTab = (i: OrderFacts): boolean => !!waitingFor(i) || needsSupport(i);

/** The To work on tab (named Open until 26 Dec 2026, when open came to mean every job not done): not finished, not
 *  waiting for its owner or for the office, not a pass key for a later day. A technician asking for support keeps his
 *  job here too: it is his, under way. */
export const onOpenTab = (i: OrderFacts, tomorrow: string): boolean => i.state !== 'resolved' && !awaitingOwner(i) && !isOffDayPassKey(i, tomorrow) && !waitingFor(i);

/** Open jobs in the order they are worked: Urgent, Pass key, then Normal one by one by due date (the day reported when none). */
export const openOrder = (a: OrderFacts, b: OrderFacts): number =>
  JOB_ORDER[typeOf(a)] - JOB_ORDER[typeOf(b)] || (a.dueOn ?? a.reportedAt.slice(0, 10)).localeCompare(b.dueOn ?? b.reportedAt.slice(0, 10)) || a.reportedAt.localeCompare(b.reportedAt);
