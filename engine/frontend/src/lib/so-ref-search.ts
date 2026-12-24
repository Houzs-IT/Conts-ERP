import { customerRefOf } from './customer-ref';

export type SoRefStamp = { so_ref?: string | null; so_customer_so_no?: string | null };

export type SoRefStampCamel = { soRef?: string | null; soCustomerSoNo?: string | null };

export const soRefOfStamp = (r: SoRefStamp | null | undefined): string =>
  customerRefOf({ ref: r?.so_ref ?? null, customer_so_no: r?.so_customer_so_no ?? null });

export const soRefOfCamelStamp = (r: SoRefStampCamel | null | undefined): string =>
  customerRefOf({ ref: r?.soRef ?? null, customer_so_no: r?.soCustomerSoNo ?? null });

type SearchPart = string | number | null | undefined;

export const searchText = (parts: ReadonlyArray<SearchPart>): string =>
  parts
    .filter((p) => p != null && p !== '')
    .map((p) => String(p).toLowerCase())
    .join('\n');

export function matchesSearch(parts: ReadonlyArray<SearchPart>, term: string): boolean {
  const q = term.trim().toLowerCase();
  if (!q) return true;
  return searchText(parts).includes(q);
}

export type DeliveryReturnSearchRow = {
  return_number?: string | null;
  do_doc_no?: string | null;
  debtor_name?: string | null;
  debtor_code?: string | null;
  salesperson_id?: string | number | null;
  ref?: string | null;
  customer_so_no?: string | null;
  branding?: string | null;
  sales_location?: string | null;
  reason?: string | null;
  venue?: string | null;
  so_project?: string | null;
};

export const deliveryReturnSearchParts = (r: DeliveryReturnSearchRow): SearchPart[] => [
  r.return_number,
  r.do_doc_no,
  r.debtor_name,
  r.debtor_code,
  r.salesperson_id,
  customerRefOf(r),
  r.branding,
  r.sales_location,
  r.reason,
  r.venue,
  r.so_project,
];

export const deliveryReturnSearchText = (r: DeliveryReturnSearchRow): string =>
  searchText(deliveryReturnSearchParts(r));

export const deliveryReturnMatchesSearch = (r: DeliveryReturnSearchRow, term: string): boolean =>
  matchesSearch(deliveryReturnSearchParts(r), term);
