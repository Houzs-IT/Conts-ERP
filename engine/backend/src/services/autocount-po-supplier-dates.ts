import { acUdfDate } from './autocount-writeback';

export interface PoSupplierDates {
  supplier_delivery_date_2?: string | null;
  supplier_delivery_date_3?: string | null;
  supplier_delivery_date_4?: string | null;
}

export const PO_SUPPLIER_DATE_AC_UDF = [
  ['supplier_delivery_date_2', 'EDate'],
  ['supplier_delivery_date_3', 'EDate2'],
  ['supplier_delivery_date_4', 'EDate3'],
] as const;

export function poSupplierDateUdf(header: PoSupplierDates): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [col, key] of PO_SUPPLIER_DATE_AC_UDF) {
    const d = acUdfDate(header[col]);
    if (d) out[key] = d;
  }
  return out;
}

export function poSourceSoUdf(header: { source_so_no: string | null }): Record<string, string> {
  const no = (header.source_so_no ?? '').trim();
  return no ? { SONo: no } : {};
}

export function poEditHeader(
  header: { creditor_name: string | null; notes: string | null; ref: string | null; source_so_no: string | null } & PoSupplierDates,
): Record<string, string | Record<string, string>> {
  const out: Record<string, string | Record<string, string>> = {};
  const creditor = (header.creditor_name ?? '').trim();
  const notes = (header.notes ?? '').trim();
  const ref = (header.ref ?? '').trim();
  if (creditor) out.CreditorName = creditor;
  if (notes) out.Description = notes;
  if (ref) out.Ref = ref;
  const udf = { ...poSupplierDateUdf(header), ...poSourceSoUdf(header) };
  if (Object.keys(udf).length) out.UDF = udf;
  return out;
}
