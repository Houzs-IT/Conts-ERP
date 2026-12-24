export type CustomerRefHeader = {
  customer_so_no?: string | null;
  po_doc_no?: string | null;
  ref?: string | null;
};

export function customerRefOf(header: CustomerRefHeader | null | undefined): string {
  return (header?.ref || header?.customer_so_no || header?.po_doc_no || '').trim();
}
