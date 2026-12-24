export function afterCreatePath(createdPath: string, sourcePath: string | null): string {
  return sourcePath ?? createdPath;
}

const detail = (base: string) => (id: string | null | undefined): string | null =>
  id ? `${base}/${encodeURIComponent(id)}` : null;

export const sourceDocPath = {
  salesOrder: detail('/scm/sales-orders'),
  deliveryOrder: detail('/scm/delivery-orders'),
  purchaseOrder: detail('/scm/purchase-orders'),
  goodsReceipt: detail('/scm/grns'),
  consignmentOrder: detail('/scm/consignment-orders'),
  consignmentNote: detail('/scm/consignment-notes'),
  purchaseConsignmentOrder: detail('/scm/purchase-consignment-orders'),
  purchaseConsignmentReceive: detail('/scm/purchase-consignment-receives'),
  paymentRequest: (id: string | null | undefined): string | null => (id ? `/scm/payment-requests?open=${encodeURIComponent(id)}` : null),
};
