export const DO_STATUS_BUCKETS: Record<string, string[]> = {
  draft: ['DRAFT'],
  loaded: ['LOADED'],
  dispatched: ['DISPATCHED'],
  in_transit: ['IN_TRANSIT'],
  delivered: ['SIGNED', 'DELIVERED'],
  invoiced: ['INVOICED'],
  cancelled: ['CANCELLED'],
};
