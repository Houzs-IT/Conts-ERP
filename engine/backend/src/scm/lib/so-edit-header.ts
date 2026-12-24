import {
  BRANDING_MAP, LOCATION_MAP, VENUE_MAP,
} from '../../services/autocount-master-maps';
import {
  acUdfDate,
  acUdfMoney,
  bookSpelling,
  bookSpellingOrOwn,
  clearedAcKeys,
  composePaymentUdf,
  resolveAcAgent,
  soBranding,
  soReference,
  soInvoiceAddress,
  type ErpLine,
  type ErpPaymentRef,
} from '../../services/autocount-writeback';
import {
  SO_PROCESSING_DATE_AC_UDF,
  SO_PROCESSING_DATE_COLUMN,
} from '../shared/so-processing-date';

const present = (o: Record<string, string | null>): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(o)) if (v != null && v !== '') out[k] = v;
  return out;
};

function deliverAddressOf(h: Record<string, unknown>): Record<string, string | null> {
  const inv = soInvoiceAddress(h);
  return {
    DeliverAddr1: inv.InvAddr1,
    DeliverAddr2: inv.InvAddr2,
    DeliverAddr3: inv.InvAddr3,
    DeliverAddr4: inv.InvAddr4,
  };
}

export function soEditHeader(
  h: Record<string, unknown>,
  salespersonName: string | null,
  lines: ErpLine[],
  /** REQUIRED, never optional: it decides what the account book says a live
   *  customer still owes. `null` omits the key and keeps the book's own. */
  outstandingSen: number | null,
  paymentRefs: readonly ErpPaymentRef[],
  touchedFields: readonly string[] = [],
): Record<string, string | null | Record<string, string>> {
  const out: Record<string, string | null | Record<string, string>> = present({
    DebtorName: (h.debtor_name as string) ?? null,
    Attention: (h.debtor_name as string) ?? null,
    Ref: soReference(h),
    Phone1: (h.phone as string) ?? null,
    DeliverPhone1: (h.emergency_contact_phone as string) ?? null,
    ...soInvoiceAddress(h),
    ...deliverAddressOf(h),
    SalesExemptionExpiryDate: acUdfDate(h.customer_delivery_date as string | null | undefined),
  });
  const agent = resolveAcAgent((h.agent as string) ?? null, salespersonName);
  if (agent) out.Agent = agent;
  const loc = bookSpellingOrOwn((h.sales_location as string) ?? null, LOCATION_MAP);
  if (loc) out.SalesLocation = loc;
  if (h.so_date) out.DocDate = String(h.so_date);

  const udf: Record<string, string> = {};
  const branding = bookSpelling(soBranding((h.branding as string) ?? null, lines), BRANDING_MAP);
  if (branding) udf.BRANDING = branding;
  const venue = bookSpellingOrOwn((h.venue as string) ?? null, VENUE_MAP);
  if (venue) udf.VENUE = venue;
  const pdate = acUdfDate(h[SO_PROCESSING_DATE_COLUMN] as string | null | undefined);
  if (pdate) udf[SO_PROCESSING_DATE_AC_UDF] = pdate;
  /* The outstanding balance, and the one UDF whose ZERO must be sent: an order
     the customer has now settled has to stop showing a debt in the account
     book, and `acUdfMoney` renders that as "0.00" precisely so this `if` does
     not drop it. Only a null — the ERP has no answer — omits the key. */
  const balance = acUdfMoney(outstandingSen);
  if (balance != null) udf.BALANCE = balance;

  const cleared = clearedAcKeys(touchedFields, h);
  for (const key of cleared.header) out[key] = null;
  for (const key of cleared.udf) udf[key] = '';
  const payement = composePaymentUdf(paymentRefs);
  if (payement) udf.PAYEMENT = payement;
  if (Object.keys(udf).length) out.UDF = udf;

  return out;
}
