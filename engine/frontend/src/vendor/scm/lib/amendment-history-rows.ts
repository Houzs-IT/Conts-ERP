import type { AmendmentRow } from './so-amendment-queries';
import type { PoAmendmentRow } from './po-amendment-queries';
import { simplifiedAmendmentPill, type StatusTone } from './status-pill';
import { soAmendmentDeskLabelOf } from './amendment-queue-rows';

export type AmendmentHistoryRow = {
  id: string;
  amendmentNo: string;
  raisedAt: string | null;
  requestedByStaffId: string | null;
  context: string | null;
  reason: string | null;
  statusLabel: string;
  statusTone: StatusTone;
  detailPath: string;
};

const WITHDRAWN_LABEL = 'Withdrawn';

const amendmentNoLabelOf = (amendmentNo: string | number | null): string => String(amendmentNo ?? '').trim() || '-';

const statusOf = (
  status: string,
  resolution: string | null | undefined,
): Pick<AmendmentHistoryRow, 'statusLabel' | 'statusTone'> => {
  if (resolution === 'WITHDRAWN') return { statusLabel: WITHDRAWN_LABEL, statusTone: 'neutral' };
  const pill = simplifiedAmendmentPill(status);
  return { statusLabel: pill.label, statusTone: pill.tone };
};

export const soAmendmentHistoryRowOf = (row: AmendmentRow): AmendmentHistoryRow => ({
  id: row.id,
  amendmentNo: amendmentNoLabelOf(row.amendment_no),
  raisedAt: row.created_at,
  requestedByStaffId: row.requested_by,
  context: soAmendmentDeskLabelOf(row),
  reason: row.reason?.trim() || null,
  ...statusOf(row.status, row.resolution),
  detailPath: `/scm/amendments/${row.id}`,
});

export const poAmendmentHistoryRowOf = (row: PoAmendmentRow): AmendmentHistoryRow => {
  const sourceNo = String(row.source_so_amendment_no ?? '').trim();
  return {
    id: row.id,
    amendmentNo: amendmentNoLabelOf(row.amendment_no),
    raisedAt: row.created_at,
    requestedByStaffId: row.requested_by,
    context: sourceNo ? `SO amendment ${sourceNo}` : null,
    reason: row.reason?.trim() || null,
    ...statusOf(row.status, row.resolution),
    detailPath: `/scm/po-amendments/${row.id}`,
  };
};
