import type { AmendmentRow } from './so-amendment-queries';
import {
  cancelRequestLine,
  docTypeOfRow,
  pendingLevel,
  type CancelRequestRow,
} from './document-cancel-queries';
import { AMENDMENT_APPROVER_LABEL, AMENDMENT_APPROVER_TONE, soAmendmentApprover } from './amendment-approver';
import { customerRefOf } from '../../../lib/customer-ref';
import { amendmentBucketOf, compareAmendmentsForList, simplifiedAmendmentPill, type AmendmentBucket } from './status-pill';

export type AmendmentQueueKind = 'AMENDMENT' | 'CANCEL';

export type AmendmentQueueRow = {
  key: string;
  kind: AmendmentQueueKind;
  kindLabel: string;
  soDocNo: string;
  reference: string;
  project: string;
  numberLabel: string;
  approverKey: string;
  approverLabel: string;
  approverTone: { bg: string; fg: string };
  requestedByStaffId: string | null;
  requestedByName: string | null;
  reason: string;
  bucket: AmendmentBucket;
  statusLabel: string;
  createdAt: string | null;
  amendment: AmendmentRow | null;
  cancel: CancelRequestRow | null;
};

export const cancelBucketOf = (status: string | null | undefined): AmendmentBucket => {
  switch (String(status ?? '').toUpperCase()) {
    case 'REJECTED':
    case 'WITHDRAWN':
      return 'REJECTED';
    case 'APPROVED':
    case 'EXECUTED':
      return 'APPROVED';
    default:
      return 'REQUESTED';
  }
};

export const CANCEL_TONE = { bg: 'var(--badge-cancel-bg, rgba(184, 51, 31, 0.13))', fg: 'var(--badge-cancel-fg, #A12C18)' };

/** Which desk a cancellation waits on — level 1 is the Sales Director, level 2
 *  the Purchaser (backend/src/scm/shared/document-cancel.ts CANCEL_APPROVE_KEY).
 *  Nothing is waiting once it is signed, refused or withdrawn. */
export const cancelApproverLabel = (row: Pick<CancelRequestRow, 'status'>): string => {
  const level = pendingLevel(row.status);
  if (level === 1) return 'Sales Director';
  if (level === 2) return 'Purchaser';
  return '—';
};

export const cancelApproverKey = (row: Pick<CancelRequestRow, 'status'>): string => {
  const level = pendingLevel(row.status);
  return level == null ? 'CANCEL' : `CANCEL_L${level}`;
};

export const soAmendmentDeskLabelOf = (a: AmendmentRow): string =>
  a.resolution === 'RENOVATION_VO' ? 'Applied directly' : AMENDMENT_APPROVER_LABEL[soAmendmentApprover(a.lane)];

export const amendmentQueueRowOf = (a: AmendmentRow, reference: string): AmendmentQueueRow => ({
  key: `amendment:${a.id}`,
  kind: 'AMENDMENT',
  kindLabel: 'Variation order',
  soDocNo: a.so_doc_no,
  reference,
  project: a.so_project ?? '',
  numberLabel: String(a.amendment_no ?? '').trim() || '—',
  approverKey: soAmendmentApprover(a.lane),
  approverLabel: soAmendmentDeskLabelOf(a),
  approverTone: AMENDMENT_APPROVER_TONE[soAmendmentApprover(a.lane)],
  requestedByStaffId: a.requested_by ?? null,
  requestedByName: null,
  reason: (a.reason ?? '').trim(),
  bucket: amendmentBucketOf(a.status),
  statusLabel: simplifiedAmendmentPill(a.status).label,
  createdAt: a.created_at ?? null,
  amendment: a,
  cancel: null,
});

export const cancelRequestReferenceOf = (r: Pick<CancelRequestRow, 'doc_ref' | 'doc_customer_so_no'>): string =>
  customerRefOf({ ref: r.doc_ref ?? null, customer_so_no: r.doc_customer_so_no ?? null });

export const cancelQueueRowOf = (r: CancelRequestRow): AmendmentQueueRow => ({
  key: `cancel:${r.id}`,
  kind: 'CANCEL',
  kindLabel: 'Cancellation',
  soDocNo: r.doc_number || r.doc_key,
  reference: cancelRequestReferenceOf(r),
  project: '',
  numberLabel: 'Cancel',
  approverKey: cancelApproverKey(r),
  approverLabel: cancelApproverLabel(r),
  approverTone: CANCEL_TONE,
  requestedByStaffId: null,
  requestedByName: r.requested_by_name ?? null,
  reason: r.reason.trim(),
  bucket: cancelBucketOf(r.status),
  statusLabel: cancelRequestLine(r),
  createdAt: r.requested_at,
  amendment: null,
  cancel: r,
});

const ORDER = compareAmendmentsForList<AmendmentQueueRow>((r) => r.bucket, (r) => r.createdAt);

export function buildAmendmentQueueRows(
  amendments: readonly AmendmentRow[],
  cancelRequests: readonly CancelRequestRow[],
  referenceOf: (a: AmendmentRow) => string,
): AmendmentQueueRow[] {
  const rows = [
    ...amendments.map((a) => amendmentQueueRowOf(a, referenceOf(a))),
    ...cancelRequests.filter((r) => docTypeOfRow(r) === 'so').map(cancelQueueRowOf),
  ];
  return rows.sort(ORDER);
}
