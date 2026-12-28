import type { PoAmendmentRow } from './po-amendment-queries';
import type { AmendmentRow } from './so-amendment-queries';
import { PO_AMENDMENT_APPROVER, soAmendmentApprover, type AmendmentApprover } from './amendment-approver';

type InboxRowBase = {
  key: string;
  id: string;
  poLabel: string;
  amendmentNo: string;
  approver: AmendmentApprover;
  requestedBy: string | null;
  reason: string | null;
  status: string;
  createdAt: string | null;
};

export type PoAmendmentInboxRow =
  | (InboxRowBase & { kind: 'po'; soDocNo: null })
  | (InboxRowBase & { kind: 'so'; soDocNo: string });

export const PO_AMENDMENT_INBOX_SOURCE_LABEL: Record<PoAmendmentInboxRow['kind'], string> = {
  po: 'PO amendment',
  so: 'From VO',
};

export function buildPoAmendmentInbox(
  direct: readonly PoAmendmentRow[],
  soAmendments: readonly AmendmentRow[],
): PoAmendmentInboxRow[] {
  const directRows = direct.map((a): PoAmendmentInboxRow => ({
    key: `po:${a.id}`,
    kind: 'po',
    id: a.id,
    soDocNo: null,
    poLabel: a.po_number,
    amendmentNo: String(a.amendment_no ?? ''),
    approver: PO_AMENDMENT_APPROVER,
    requestedBy: a.requested_by ?? null,
    reason: a.reason ?? null,
    status: a.status,
    createdAt: a.created_at ?? null,
  }));
  const soDriven = soAmendments
    .filter((a) => (a.bound_pos?.length ?? 0) > 0 && a.lane !== 'DELIVERY')
    .map((a): PoAmendmentInboxRow => ({
      key: `so:${a.id}`,
      kind: 'so',
      id: a.id,
      soDocNo: a.so_doc_no,
      poLabel: (a.bound_pos ?? []).map((p) => p.po_number).join(', '),
      amendmentNo: String(a.amendment_no ?? ''),
      approver: soAmendmentApprover(a.lane),
      requestedBy: a.requested_by ?? null,
      reason: a.reason ?? null,
      status: a.status,
      createdAt: a.created_at ?? null,
    }));
  return [...directRows, ...soDriven];
}
