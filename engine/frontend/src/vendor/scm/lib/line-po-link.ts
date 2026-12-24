export type LinePoFields = {
  source_po_id?: string | null;
  source_po_number?: string | null;
};

export type LinePoLink = { id: string; number: string };

export const linePoLink = (line: LinePoFields): LinePoLink | null => {
  const id = (line.source_po_id ?? '').trim();
  const number = (line.source_po_number ?? '').trim();
  return id && number ? { id, number } : null;
};

export const poDetailHref = (poId: string): string => `/scm/purchase-orders/${encodeURIComponent(poId)}`;
