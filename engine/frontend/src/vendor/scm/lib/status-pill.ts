export type StatusTone = 'neutral' | 'info' | 'progress' | 'success' | 'danger' | 'pending';

export const STATUS_TONES: Record<StatusTone, { bg: string; fg: string }> = {
  neutral:  { bg: 'var(--badge-status-neutral-bg, rgba(34, 31, 32, 0.08))',   fg: 'var(--fg-muted)' },
  info:     { bg: 'var(--badge-status-info-bg, rgba(166, 71, 30, 0.12))',  fg: 'var(--c-burnt)' },
  progress: { bg: 'var(--badge-status-progress-bg, rgba(166, 71, 30, 0.18))',  fg: 'var(--c-burnt)' },
  success:  { bg: 'var(--badge-status-success-bg, rgba(47, 93, 79, 0.28))',   fg: 'var(--c-secondary-a, #2F5D4F)' },
  danger:   { bg: 'var(--badge-status-danger-bg, rgba(184, 51, 31, 0.10))',  fg: 'var(--c-festive-b, #B8331F)' },
  pending:  { bg: 'var(--badge-status-pending-bg, rgba(214, 158, 46, 0.18))', fg: 'var(--badge-status-pending-fg, #875800)' },
};

export type StatusDocType =
  | 'po' | 'production' | 'grn' | 'pi' | 'pr'
  | 'so' | 'do' | 'si' | 'dr'
  | 'stockTransfer' | 'stockTake'
  | 'soAmendment' | 'soAmendmentLane' | 'poAmendment' | 'pv'
  | 'dpOrder';

type Entry = { label: string; tone: StatusTone };

const PO: Record<string, Entry> = {
  DRAFT:              { label: 'Draft',              tone: 'pending' },
  SUBMITTED:          { label: 'Submitted',          tone: 'info' },
  PARTIALLY_RECEIVED: { label: 'Partially Received', tone: 'progress' },
  RECEIVED:           { label: 'Received',           tone: 'success' },
  CANCELLED:          { label: 'Cancelled',          tone: 'danger' },
  ON_HOLD:            { label: 'On Hold',            tone: 'pending' },
};
const PRODUCTION: Record<string, Entry> = { ...PO, RECEIVED: { label: 'Complete', tone: 'success' } };
const GRN: Record<string, Entry> = {
  DRAFT:     { label: 'Draft',     tone: 'pending' },
  POSTED:    { label: 'Submitted', tone: 'info' },
  CLOSED:    { label: 'Closed',    tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
  ON_HOLD:   { label: 'On Hold',   tone: 'pending' },
};
const PI: Record<string, Entry> = {
  DRAFT:          { label: 'Draft',          tone: 'pending' },
  POSTED:         { label: 'Submitted',      tone: 'info' },
  PARTIALLY_PAID: { label: 'Partially Paid', tone: 'progress' },
  PAID:           { label: 'Paid',           tone: 'success' },
  VOID:           { label: 'Void',           tone: 'danger' },
  CANCELLED:      { label: 'Cancelled',      tone: 'danger' },
  ON_HOLD:        { label: 'On Hold',        tone: 'pending' },
};
const PR: Record<string, Entry> = {
  POSTED:    { label: 'Confirmed', tone: 'info' },
  COMPLETED: { label: 'Completed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};
const SO: Record<string, Entry> = {
  DRAFT:         { label: 'Draft',         tone: 'pending' },
  CONFIRMED:     { label: 'Submitted',     tone: 'info' },
  IN_PRODUCTION: { label: 'In Production', tone: 'progress' },
  READY_TO_SHIP: { label: 'Ready to Ship', tone: 'success' },
  SHIPPED:       { label: 'Shipped',       tone: 'success' },
  DELIVERED:     { label: 'Delivered',     tone: 'success' },
  INVOICED:      { label: 'Invoiced',      tone: 'neutral' },
  CLOSED:        { label: 'Closed',        tone: 'neutral' },
  ON_HOLD:       { label: 'On Hold',       tone: 'progress' },
  RETURNED:      { label: 'Returned',      tone: 'pending' },
  CANCELLED:     { label: 'Cancelled',     tone: 'danger' },
  RENO_CONFIRMED:   { label: 'Contract confirmed', tone: 'info' },
  RENO_IN_PROGRESS: { label: 'Works in progress',  tone: 'progress' },
  RENO_COMPLETED:   { label: 'Works completed',    tone: 'success' },
};
const DO: Record<string, Entry> = {
  DRAFT:      { label: 'Draft delivery', tone: 'pending' },
  LOADED:     { label: 'Confirmed',  tone: 'info' },
  DISPATCHED: { label: 'Loaded',     tone: 'progress' },
  IN_TRANSIT: { label: 'In Transit', tone: 'progress' },
  SIGNED:     { label: 'Signed',     tone: 'success' },
  DELIVERED:  { label: 'Delivered',  tone: 'success' },
  INVOICED:   { label: 'Invoiced',   tone: 'neutral' },
  CANCELLED:  { label: 'Cancelled',  tone: 'danger' },
};
const SI: Record<string, Entry> = {
  DRAFT:          { label: 'Draft',          tone: 'pending' },
  SENT:           { label: 'Submitted',      tone: 'info' },
  PARTIALLY_PAID: { label: 'Partially Paid', tone: 'progress' },
  PAID:           { label: 'Paid',           tone: 'success' },
  OVERDUE:        { label: 'Overdue',        tone: 'danger' },
  VOID:           { label: 'Void',           tone: 'danger' },
  CANCELLED:      { label: 'Cancelled',      tone: 'danger' },
};
const DR: Record<string, Entry> = {
  DRAFT:        { label: 'Draft',        tone: 'pending' },
  PENDING:      { label: 'Pending',      tone: 'info' },
  RECEIVED:     { label: 'Received',     tone: 'success' },
  INSPECTED:    { label: 'Inspected',    tone: 'success' },
  REFUNDED:     { label: 'Refunded',     tone: 'success' },
  CREDIT_NOTED: { label: 'Credit Noted', tone: 'success' },
  REJECTED:     { label: 'Rejected',     tone: 'danger' },
  CANCELLED:    { label: 'Cancelled',    tone: 'danger' },
};
const STOCK_TRANSFER: Record<string, Entry> = {
  POSTED:    { label: 'Confirmed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};
const STOCK_TAKE: Record<string, Entry> = {
  OPEN:      { label: 'Open',      tone: 'neutral' },
  POSTED:    { label: 'Confirmed', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

const SO_AMENDMENT: Record<string, Entry> = {
  REQUESTED:        { label: 'Requested',         tone: 'info' },
  SUPPLIER_PENDING: { label: 'Supplier Pending',  tone: 'pending' },
  SO_APPROVED:      { label: 'SO Approved',        tone: 'progress' },
  PO_APPROVED:      { label: 'PO Approved',        tone: 'progress' },
  SENT:             { label: 'Sent',               tone: 'success' },
  REJECTED:         { label: 'Rejected',           tone: 'danger' },
};

const SO_AMENDMENT_LANE: Record<string, Entry> = {
  REQUESTED:   { label: 'Requested', tone: 'info' },
  SO_APPROVED: { label: 'Applied',   tone: 'success' },
  REJECTED:    { label: 'Rejected',  tone: 'danger' },
};

const PO_AMENDMENT: Record<string, Entry> = {
  REQUESTED: { label: 'Requested', tone: 'info' },
  APPROVED:  { label: 'Approved',  tone: 'success' },
  REJECTED:  { label: 'Rejected',  tone: 'danger' },
};

const PV: Record<string, Entry> = {
  DRAFT:     { label: 'Draft',    tone: 'pending' },
  POSTED:    { label: 'Approved', tone: 'success' },
  CANCELLED: { label: 'Cancelled', tone: 'danger' },
};

const DP_ORDER: Record<string, Entry> = {
  PENDING_SCHEDULE: { label: 'Pending Schedule', tone: 'pending' },
  SCHEDULED:        { label: 'Scheduled',        tone: 'success' },
  CANCELLED:        { label: 'Cancelled',        tone: 'danger' },
};

const MAPS: Record<StatusDocType, Record<string, Entry>> = {
  po: PO, production: PRODUCTION, grn: GRN, pi: PI, pr: PR,
  so: SO, do: DO, si: SI, dr: DR,
  stockTransfer: STOCK_TRANSFER, stockTake: STOCK_TAKE,
  soAmendment: SO_AMENDMENT, soAmendmentLane: SO_AMENDMENT_LANE, poAmendment: PO_AMENDMENT, pv: PV,
  dpOrder: DP_ORDER,
};

const titleCase = (raw: string): string =>
  raw.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());

export const humaniseStatusKey = (status: string | null | undefined): string =>
  status ? titleCase(String(status)) : '—';

export function resolveStatusPill(docType: StatusDocType, status: string | null | undefined): Entry {
  const s = String(status ?? '').toUpperCase();
  return MAPS[docType]?.[s] ?? { label: humaniseStatusKey(status), tone: 'neutral' };
}

export function statusLabel(docType: StatusDocType, status: string | null | undefined): string {
  return resolveStatusPill(docType, status).label;
}

export function statusVocabulary(docType: StatusDocType): string[] {
  return Object.keys(MAPS[docType]);
}

export function withStatusLabels<T extends object>(
  docType: StatusDocType,
  own: Record<string, T>,
): Record<string, T & { label: string }> {
  const out: Record<string, T & { label: string }> = {};
  for (const [status, entry] of Object.entries(own)) {
    out[status] = { ...entry, label: statusLabel(docType, status) };
  }
  return out;
}

export type AmendmentBucket = 'REQUESTED' | 'APPROVED' | 'REJECTED';

const APPLIED_STATES = ['SO_APPROVED', 'PO_APPROVED', 'SENT', 'APPROVED'];

export const amendmentBucketOf = (status: string | null | undefined): AmendmentBucket => {
  const s = String(status ?? '').toUpperCase();
  if (s === 'REJECTED') return 'REJECTED';
  if (APPLIED_STATES.includes(s)) return 'APPROVED';
  return 'REQUESTED';
};

const BUCKET_ENTRY: Record<AmendmentBucket, Entry> = {
  REQUESTED: { label: 'Requested', tone: 'info' },
  APPROVED:  { label: 'Approved',  tone: 'success' },
  REJECTED:  { label: 'Rejected',  tone: 'danger' },
};

export const simplifiedAmendmentPill = (status: string | null | undefined): Entry =>
  BUCKET_ENTRY[amendmentBucketOf(status)];

export const amendmentBucketLabel = (bucket: string): string =>
  bucket === 'all' ? 'All' : (BUCKET_ENTRY[bucket as AmendmentBucket]?.label ?? bucket);

export const AMENDMENT_BUCKET_ORDER: readonly AmendmentBucket[] = ['REQUESTED', 'APPROVED', 'REJECTED'];

export const AMENDMENT_LIST_CHIPS: ReadonlyArray<'all' | AmendmentBucket> = ['all', ...AMENDMENT_BUCKET_ORDER];

export const amendmentBucketRank = (status: string | null | undefined): number =>
  AMENDMENT_BUCKET_ORDER.indexOf(amendmentBucketOf(status));

export const compareAmendmentsForList = <T,>(
  statusOf: (row: T) => string | null | undefined,
  createdAtOf: (row: T) => string | null | undefined,
) => (a: T, b: T): number =>
  amendmentBucketRank(statusOf(a)) - amendmentBucketRank(statusOf(b))
  || String(createdAtOf(b) ?? '').localeCompare(String(createdAtOf(a) ?? ''));
