/* How a purchase order is received (owner, 6 Nov 2026): a PO to the in-house team that has a production order is
   received by completing that order, never by a goods receipt (the server refuses one, grn-from-po-core.ts). A Built-in
   PO to In-house has no production order and is received like any other. */

export const IN_HOUSE_RECEIPT_REASON = 'An in-house PO is received by completing its production order.';

export type ProductionLink = { id: string; po_number: string; status: string };

/** The production order an in-house PO is received through. Links still loading (undefined) read as in-house with no
    order to open yet, as the page always did; null = received by a goods receipt like any other PO. */
export function inHouseReceipt(
  supplierCode: string | null | undefined,
  links: readonly ProductionLink[] | undefined,
): { order: ProductionLink | null } | null {
  if (supplierCode !== 'INHOUSE') return null;
  if (links === undefined) return { order: null };
  return links.length > 0 ? { order: links[0] } : null;
}
