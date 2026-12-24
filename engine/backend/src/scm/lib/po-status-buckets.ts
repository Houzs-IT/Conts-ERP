export const PO_STATUS_BUCKETS: Record<string, string[]> = {
  draft: ['DRAFT'],
  outstanding: ['SUBMITTED', 'PARTIALLY_RECEIVED'],
  open: ['SUBMITTED'],
  partial: ['PARTIALLY_RECEIVED'],
  received: ['RECEIVED'],
  cancelled: ['CANCELLED'],
  on_hold: ['ON_HOLD'],
};
