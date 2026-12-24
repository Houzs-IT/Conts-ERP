import { approvalRefusal, OPEN_CANCEL_STATUSES, type CancelRequestLike, type Signer } from '../shared/document-cancel';

export function countCancelRequestsAwaitingSigner(rows: CancelRequestLike[], signer: Signer): number {
  return rows.filter((r) => 'level' in approvalRefusal(r, signer)).length;
}

export const CANCEL_PENDING_STATUSES = OPEN_CANCEL_STATUSES;

