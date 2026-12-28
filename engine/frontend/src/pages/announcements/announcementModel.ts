import type { AnnMediaLayout } from "../../components/AnnouncementMedia";
import {
  categoryOf,
  requiresAcknowledgement,
  type AnnouncementCategory,
} from "../../components/announcementCategory";
import { announcementStatus } from "../../lib/announcementStatus";

export {
  CATEGORY_META,
  CATEGORY_ORDER,
  categoryOf,
  categoryRequiresAck,
  type AnnouncementCategory,
} from "../../components/announcementCategory";

export type Attachment = {
  r2Key: string;
  name: string;
  mime: string;
  size?: number;
};

export type AnnouncementFile = {
  id: number;
  r2Key: string;
  name: string | null;
  mime: string | null;
  size: number | null;
  uploadedBy: number | null;
  uploadedByName: string | null;
  uploadedAt: string;
  removedBy: number | null;
  removedByName: string | null;
  removedAt: string | null;
};

export type TargetType =
  | "ALL_USERS"
  | "DEPARTMENT_IDS"
  | "POSITION_IDS"
  | "USER_IDS"
  | "MIXED";

export type Announcement = {
  id: string;
  title: string;
  body: string;
  bodyHtml?: string | null;
  isActive: boolean;
  expiresAt: string | null;
  createdAt: string | null;
  createdBy: number | null;
  createdByName?: string | null;
  remindedAt: string | null;
  updatedAt: string | null;
  attachments?: Attachment[];
  mediaLayout?: AnnMediaLayout;
  targetType?: TargetType;
  targetDeptIds?: number[];
  targetPositionIds?: number[];
  targetUserIds?: number[];
  targetCompanyIds?: number[];
  targetDivisions?: DivisionTarget[];
  excludedUserIds?: number[];
  targetDeptNames?: string[];
  targetDivisionNames?: string[];
  category?: AnnouncementCategory;
  requireAck?: boolean | null;
  scheduledAt?: string | null;
  escalatedAt?: string | null;
  /** Approval workflow (mig 20260906T1509). Absent = APPROVED — a notice from
   *  before the workflow. Nothing but APPROVED is served to readers. */
  approvalStatus?: ApprovalStatus;
  submittedBy?: number | null;
  submittedAt?: string | null;
  reviewedBy?: number | null;
  reviewedAt?: string | null;
  rejectReason?: string | null;
  refNo?: string | null;
  voidedBy?: number | null;
  voidedAt?: string | null;
  voidReason?: string | null;
  docType?: string | null;
};

export type DocumentTypeOption = { code: string; label: string; attachmentRequired: boolean };

export function docTypeOf(a: Pick<Announcement, "docType">): string {
  const v = (a.docType ?? "").trim().toUpperCase();
  return v || "ANN";
}
export function docTypeTag(a: Pick<Announcement, "docType">): string | null {
  const t = docTypeOf(a);
  return t === "ANN" ? null : t;
}

export function isVoided(a: Pick<Announcement, "voidedAt">): boolean {
  return a.voidedAt != null;
}

export type ApprovalStatus = "DRAFT" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED";

export function approvalOf(a: Pick<Announcement, "approvalStatus">): ApprovalStatus {
  return a.approvalStatus ?? "APPROVED";
}
export function isApproved(a: Pick<Announcement, "approvalStatus">): boolean {
  return approvalOf(a) === "APPROVED";
}

export type DivisionTarget = { deptId: number; division: string };

export type Company = { id: number; code: string; name: string };

export function requiresAck(
  a: Pick<Announcement, "category" | "requireAck">,
): boolean {
  return requiresAcknowledgement(a);
}

export function isArchived(
  a: Pick<Announcement, "isActive" | "expiresAt" | "category" | "voidedAt">,
  now: number = Date.now(),
): boolean {
  if (isVoided(a)) return true;
  if (!a.isActive) return true;
  if (categoryOf(a) === "SOP") return false;
  return announcementStatus(a, now) === "expired";
}

export function isScheduled(
  a: Pick<Announcement, "scheduledAt">,
  now: number = Date.now(),
): boolean {
  const raw = a.scheduledAt;
  if (!raw) return false;
  const t = Date.parse(raw);
  return Number.isFinite(t) && t > now;
}

export function ackPercent(acked: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((acked / total) * 100);
}

export function ackRateBarCls(pct: number): string {
  if (pct >= 95) return "bg-synced";
  if (pct >= 70) return "bg-primary";
  return "bg-warning-text";
}

export type ManageStatus =
  | "voided"
  | "draft"
  | "pending_approval"
  | "rejected"
  | "awaiting"
  | "escalated"
  | "complete"
  | "archived";

export const MANAGE_STATUS_META: Record<ManageStatus, { label: string; cls: string }> = {
  voided: { label: "Voided", cls: "bg-surface-dim border border-border text-ink-muted line-through" },
  draft: { label: "Draft", cls: "bg-surface-dim border border-border text-ink-muted" },
  pending_approval: { label: "Pending approval", cls: "bg-warning-bg text-warning-text" },
  rejected: { label: "Rejected", cls: "bg-err-bg text-err" },
  awaiting: { label: "Awaiting you", cls: "bg-err-bg text-err" },
  escalated: { label: "Escalated", cls: "bg-warning-bg text-warning-text" },
  complete: { label: "Complete", cls: "bg-synced-bg text-synced" },
  archived: {
    label: "Archived",
    cls: "bg-surface-dim border border-border text-ink-muted",
  },
};

export function manageStatus(
  a: Pick<Announcement, "isActive" | "expiresAt" | "category" | "approvalStatus" | "voidedAt">,
  opts: { pendingForMe: boolean; pct: number | null },
  now: number = Date.now(),
): ManageStatus {
  if (isVoided(a)) return "voided";
  const approval = approvalOf(a);
  if (approval === "DRAFT") return "draft";
  if (approval === "PENDING_APPROVAL") return "pending_approval";
  if (approval === "REJECTED") return "rejected";
  if (opts.pendingForMe) return "awaiting";
  if (isArchived(a, now)) return "archived";
  if (opts.pct != null && opts.pct < 70) return "escalated";
  return "complete";
}

export type InboxFilter =
  | "pending"
  | "all"
  | "WARNING"
  | "SOP"
  | "LEARNING"
  | "GENERAL"
  | "mine"
  | "approval";

export const INBOX_FILTERS: Array<{ id: InboxFilter; label: string }> = [
  { id: "pending", label: "Needs you" },
  { id: "approval", label: "Pending approval" },
  { id: "all", label: "All" },
  { id: "WARNING", label: "Warning" },
  { id: "SOP", label: "SOP" },
  { id: "LEARNING", label: "Learning" },
  { id: "GENERAL", label: "Notice" },
  { id: "mine", label: "Posted by me" },
];

export const MANAGE_ONLY_FILTERS: ReadonlySet<InboxFilter> = new Set<InboxFilter>(["approval"]);

export function matchesSearch(a: Announcement, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    a.title.toLowerCase().includes(q) ||
    a.body.toLowerCase().includes(q) ||
    (a.createdByName ?? "").toLowerCase().includes(q)
  );
}

export type InboxBuckets = {
  pending: Announcement[];
  recent: Announcement[];
  sopGroups: Array<{ dept: string; items: Announcement[] }>;
  sopCount: number;
};

export type InboxInput = {
  items: Announcement[];
  addressedIds: ReadonlySet<string>;
  ackedIds: ReadonlySet<string>;
  currentUserId: number | null;
  filter: InboxFilter;
  search: string;
  lookups?: NameLookups;
  now?: number;
};

export function isPendingForMe(
  a: Announcement,
  addressedIds: ReadonlySet<string>,
  ackedIds: ReadonlySet<string>,
  now: number = Date.now(),
): boolean {
  return (
    requiresAck(a) &&
    addressedIds.has(a.id) &&
    !ackedIds.has(a.id) &&
    !isArchived(a, now) &&
    !isScheduled(a, now)
  );
}

export function sopDepartmentLabel(a: Announcement, lookups: NameLookups = {}): string {
  const name = a.targetDeptNames?.[0];
  if (name) return name;
  const firstId = a.targetDeptIds?.[0] ?? a.targetDivisions?.[0]?.deptId;
  if (firstId != null) {
    const looked = lookups.departments?.get(firstId);
    if (looked) return looked;
  }
  const divisionLabel = a.targetDivisionNames?.[0];
  if (divisionLabel) return divisionLabel.split(" › ")[0];
  if (a.targetType === "ALL_USERS" || !a.targetType) return "All departments";
  return "General";
}

export function bucketInbox(input: InboxInput): InboxBuckets {
  const now = input.now ?? Date.now();
  const searched = input.items.filter((a) => matchesSearch(a, input.search));

  const pending: Announcement[] = [];
  const recent: Announcement[] = [];
  const sops: Announcement[] = [];
  for (const a of searched) {
    if (isScheduled(a, now)) continue;
    if (isPendingForMe(a, input.addressedIds, input.ackedIds, now)) {
      pending.push(a);
      continue;
    }
    if (categoryOf(a) === "SOP") {
      if (a.isActive) sops.push(a);
      continue;
    }
    if (isArchived(a, now)) continue;
    recent.push(a);
  }

  const f = input.filter;
  const filteredRecent =
    f === "pending" || f === "approval"
      ? []
      : f === "mine"
        ? recent.filter(
            (a) => input.currentUserId != null && a.createdBy === input.currentUserId,
          )
        : f === "all"
          ? recent
          : recent.filter((a) => categoryOf(a) === f);

  const groups = new Map<string, Announcement[]>();
  for (const a of sops) {
    const key = sopDepartmentLabel(a, input.lookups);
    const list = groups.get(key);
    if (list) list.push(a);
    else groups.set(key, [a]);
  }
  const sopGroups = Array.from(groups.entries())
    .sort(([x], [y]) => x.localeCompare(y))
    .map(([dept, items]) => ({ dept, items }));

  return { pending, recent: filteredRecent, sopGroups, sopCount: sops.length };
}

export type AckPerson = {
  id: number;
  name: string;
  email: string;
  departmentId?: number | null;
  departmentName?: string | null;
  positionName?: string | null;
  managerId?: number | null;
};
export type PendingState = "pending" | "reminded" | "overdue";
export type AcksData = {
  total: number;
  ackedCount: number;
  acked: Array<AckPerson & { ackedAt: string | null }>;
  pending: Array<AckPerson & { state?: PendingState; remindedAt?: string | null }>;
  byDepartment?: Array<{
    id: number | null;
    name: string;
    total: number;
    acked: number;
    pending: number;
  }>;
  remindedAt?: string | null;
  overdueAfterHours?: number;
};

export type AckSummary = Record<string, { total: number; acked: number }>;

export const PERSON_STATE_META: Record<
  PendingState | "confirmed",
  { label: string; cls: string }
> = {
  confirmed: { label: "confirmed", cls: "bg-synced-bg text-synced" },
  overdue: { label: "overdue", cls: "bg-err-bg text-err" },
  reminded: { label: "reminded", cls: "bg-warning-bg text-warning-text" },
  pending: { label: "pending", cls: "bg-surface-dim border border-border text-ink-muted" },
};

export function deptKey(id: number | null | undefined): string {
  return id == null ? "none" : String(id);
}

export function filterManageRows(input: Omit<InboxInput, "lookups">): Announcement[] {
  const now = input.now ?? Date.now();
  const searched = input.items.filter((a) => matchesSearch(a, input.search));
  const f = input.filter;
  if (f === "all") return searched;
  if (f === "pending") {
    return searched.filter((a) => isPendingForMe(a, input.addressedIds, input.ackedIds, now));
  }
  if (f === "mine") {
    return searched.filter(
      (a) => input.currentUserId != null && a.createdBy === input.currentUserId,
    );
  }
  if (f === "approval") {
    return searched.filter((a) => approvalOf(a) === "PENDING_APPROVAL");
  }
  return searched.filter((a) => categoryOf(a) === f);
}

export type ManageStats = {
  awaitingYou: number;
  liveNotices: number;
  avgAckRate: number | null;
  escalated: number;
  pendingApproval: number;
};

export function manageStats(
  items: Announcement[],
  summary: AckSummary | null,
  addressedIds: ReadonlySet<string>,
  ackedIds: ReadonlySet<string>,
  now: number = Date.now(),
): ManageStats {
  let awaitingYou = 0;
  let liveNotices = 0;
  let escalated = 0;
  let pendingApproval = 0;
  let pctSum = 0;
  let pctCount = 0;
  for (const a of items) {
    if (isPendingForMe(a, addressedIds, ackedIds, now)) awaitingYou += 1;
    if (approvalOf(a) === "PENDING_APPROVAL") pendingApproval += 1;
    if (!isApproved(a) || isArchived(a, now) || isScheduled(a, now)) continue;
    liveNotices += 1;
    const s = summary?.[a.id];
    if (!s || s.total <= 0) continue;
    const pct = ackPercent(s.acked, s.total);
    pctSum += pct;
    pctCount += 1;
    if (pct < 70) escalated += 1;
  }
  return {
    awaitingYou,
    liveNotices,
    avgAckRate: summary && pctCount > 0 ? Math.round(pctSum / pctCount) : null,
    escalated,
    pendingApproval,
  };
}

export function receiptsCsv(a: Announcement, acks: AcksData): string {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [
    ["Notice", "Doc no", "Name", "Email", "Department", "Position", "Status", "Acknowledged at"].map(esc).join(","),
  ];
  for (const p of acks.acked) {
    lines.push(
      [a.title, docNo(a), p.name, p.email, p.departmentName ?? "", p.positionName ?? "", "confirmed", p.ackedAt ?? ""]
        .map(esc)
        .join(","),
    );
  }
  for (const p of acks.pending) {
    lines.push(
      [a.title, docNo(a), p.name, p.email, p.departmentName ?? "", p.positionName ?? "", p.state ?? "pending", ""]
        .map(esc)
        .join(","),
    );
  }
  return lines.join("\r\n");
}

export function docNo(a: Pick<Announcement, "id" | "refNo">): string {
  const ref = a.refNo?.trim();
  return ref ? ref : a.id.toUpperCase();
}

export function companyScopeLabel(
  ids: number[] | undefined,
  companies: Company[],
): string {
  const list = ids ?? [];
  if (companies.length === 0) return "";
  if (list.length === 0 || list.length >= companies.length) {
    return companies.length === 2 ? "Both" : "All companies";
  }
  return list
    .map((id) => companies.find((co) => co.id === id)?.code ?? `#${id}`)
    .join(" / ");
}

export type NameLookups = {
  departments?: ReadonlyMap<number, string>;
  positions?: ReadonlyMap<number, string>;
  users?: ReadonlyMap<number, string>;
};

export function audienceLabel(a: Announcement, lookups: NameLookups = {}): string {
  const t = a.targetType ?? "ALL_USERS";
  if (t === "ALL_USERS") return "All staff";
  const parts: string[] = [];
  const deptIds = a.targetDeptIds ?? [];
  if (deptIds.length) {
    const names =
      a.targetDeptNames && a.targetDeptNames.length === deptIds.length
        ? a.targetDeptNames
        : deptIds.map((id) => lookups.departments?.get(id) ?? `Dept #${id}`);
    parts.push(names.join(" + "));
  }
  const divisions = a.targetDivisions ?? [];
  if (divisions.length) {
    const labels =
      a.targetDivisionNames && a.targetDivisionNames.length === divisions.length
        ? a.targetDivisionNames
        : divisions.map(
            (d) => `${lookups.departments?.get(d.deptId) ?? `Dept #${d.deptId}`} › ${d.division}`,
          );
    parts.push(labels.join(" + "));
  }
  const posIds = a.targetPositionIds ?? [];
  if (posIds.length) {
    parts.push(
      posIds.map((id) => lookups.positions?.get(id) ?? `Position #${id}`).join(" + "),
    );
  }
  const userIds = a.targetUserIds ?? [];
  if (userIds.length) {
    const named = userIds.map((id) => lookups.users?.get(id));
    parts.push(
      named.every(Boolean)
        ? (named as string[]).join(", ")
        : `${userIds.length} ${userIds.length === 1 ? "person" : "people"}`,
    );
  }
  const excluded = a.excludedUserIds ?? [];
  if (excluded.length) parts.push(`${excluded.length} unticked`);
  return parts.length ? parts.join(" · ") : "—";
}
