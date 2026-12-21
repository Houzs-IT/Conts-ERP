/* One supplier bill is owed once. A second live bill carrying the same
   supplier's bill number is the same debt booked twice, whichever page it was
   entered on. Ported from Houzs (lib/duplicate-supplier-bill.ts, #5535), which
   compares purchase invoices and AP invoices within their own table; Conts
   compares the two together (chew, 21 Dec 2026): a bill brought from AutoCount
   is a purchase invoice here, and was entered again as an AP invoice.

   CANCELLED rows are not live and never block.

   Conts: Houzs splits AP invoices by doc kind (invoice / debit note); Conts has
   no debit-note kind, but it has the QUOTATION (ap_invoices.provisional, SOP
   3.8) — a bill booked on the supplier's quotation before the formal invoice
   comes. A quotation's number is a quotation number, not a bill number, so a
   quotation is never refused beside a formal invoice: that one is asked about
   (conts/already-booked.ts). Two live quotations with the same number, or two
   formal invoices, are refused. AutoCount never said which of the two a bill
   was, so a bill brought from it pairs with both. A bill made from a payment
   request is the request's one bill (one live bill per request, mig 0329) and
   is checked like any other. */

/** The bill number as it is shown: whitespace out, upper case. */
export const billRefKey = (s: unknown): string =>
  typeof s === 'string' ? s.replace(/\s+/g, '').toUpperCase() : '';

/** A number that can say which bill it is: "-", "NIL" and "CASH" cannot. */
export const isBillNumber = (s: unknown): s is string => typeof s === 'string' && /\p{N}/u.test(s);

/** Its runs of letters and of digits, upper case, without leading zeros: "IV/2609/00841" is IV, 2609, 841. */
export const billRuns = (s: string): string[] =>
  (s.toUpperCase().match(/\p{L}+|\p{N}+/gu) ?? []).map((r) => r.replace(/^0+(?=\d)/, ''));
const lettersAndDigits = (s: string) => s.toUpperCase().replace(/[^\p{L}\p{N}]/gu, '');
const typedWhole = (s: string) => !/[^\p{L}\p{N}]/u.test(s.trim());

/** The same bill number, however it was typed: spaces, dashes, slashes, case and leading zeros do not count. "1-12" and
 *  "11-2" are two numbers; "112" may be either of them typed without its dash. */
export function sameBillNumber(a: unknown, b: unknown): boolean {
  if (!isBillNumber(a) || !isBillNumber(b)) return false;
  const x = billRuns(a); const y = billRuns(b);
  if (x.length === y.length && x.every((r, i) => r === y[i])) return true;
  return (typedWhole(a) || typedWhole(b)) && (x.join('') === y.join('') || lettersAndDigits(a) === lettersAndDigits(b));
}

export type BillTable = 'purchase_invoices' | 'ap_invoices';
/** What a live bill was booked on: the supplier's quotation (true), its formal invoice (false), or null for one brought
 *  from AutoCount, which did not say. */
export type OnQuotation = boolean | null;
export const samePaper = (a: OnQuotation, b: OnQuotation): boolean => a === null || b === null || a === b;

/* eslint-disable @typescript-eslint/no-explicit-any -- the SCM PostgREST client is untyped everywhere it is passed */
type Sb = { from(table: string): any };
type Row = Record<string, any>;

/** The columns the three readers below need, per table. */
export const BILL_COLS: Record<BillTable, string> = {
  ap_invoices: 'id, invoice_number, status, supplier_invoice_ref, provisional',
  purchase_invoices: 'id, invoice_number, status, supplier_invoice_ref, opening_balance, linked_ac_docno',
};
/** Brought from AutoCount: a bill still open there on the opening day (migration 0136). */
export const fromAutoCount = (r: Row): boolean => r.opening_balance === true;
export const onQuotation = (table: BillTable, r: Row): OnQuotation =>
  table === 'ap_invoices' ? r.provisional === true : fromAutoCount(r) ? null : false;
/** The supplier's numbers a bill answers to. One brought from AutoCount is named by the supplier's number, and keeps the
 *  number it was opened under (often the supplier's order) once its formal invoice's is on it. */
export const billNumbers = (r: Row): string[] =>
  [r.supplier_invoice_ref, ...(fromAutoCount(r) ? [r.invoice_number, r.linked_ac_docno] : [])].filter(isBillNumber);

/** An ilike pattern for numbers with this one's digits in this order, so stored spacing, dashes and zeros cannot hide a
 *  match; which of them are the same is sameBillNumber's to say. */
export const digitsLike = (ref: string): string => `%${[...billRuns(ref).join('').replace(/\D/g, '')].join('%')}%`;
/** A query on a bill table, narrowed to the bills that may carry this number. */
export const numberedLike = (table: BillTable, q: any, ref: string): any =>
  table === 'ap_invoices'
    ? q.ilike('supplier_invoice_ref', digitsLike(ref))
    : q.or(['supplier_invoice_ref', 'invoice_number', 'linked_ac_docno'].map((c) => `${c}.ilike.${digitsLike(ref)}`).join(','));

export type DuplicateBill = { id: string; kind: 'PI' | 'API'; invoiceNumber: string; status: string; fromAutoCount: boolean };

/** The live bill this supplier already has with this number, on either page. `excludeId` is the row being edited (null
 *  on create); `quotation` is what the bill being saved is booked on. */
export async function findDuplicateSupplierBill(
  sb: Sb,
  q: { companyId: number; supplierId: string; ref: unknown; excludeId: string | null; quotation: OnQuotation },
): Promise<{ ok: true; duplicate: DuplicateBill | null } | { ok: false; reason: string }> {
  const ref = q.ref;
  if (!isBillNumber(ref) || !q.supplierId) return { ok: true, duplicate: null };
  const live = (table: BillTable) => numberedLike(table, sb.from(table).select(BILL_COLS[table])
    .eq('company_id', q.companyId).eq('supplier_id', q.supplierId).neq('status', 'CANCELLED'), ref);
  const [api, pi] = await Promise.all([live('ap_invoices'), live('purchase_invoices')]);
  const failed = api.error ?? pi.error;
  if (failed) return { ok: false, reason: String(failed.message ?? failed) };
  const pick = (table: BillTable, rows: Row[]): DuplicateBill | null => {
    const r = rows.find((x) => String(x.id) !== q.excludeId
      && String(x.status ?? '').toUpperCase() !== 'CANCELLED'
      && samePaper(onQuotation(table, x), q.quotation)
      && billNumbers(x).some((n) => sameBillNumber(n, ref)));
    return r ? { id: String(r.id), kind: table === 'ap_invoices' ? 'API' : 'PI', invoiceNumber: String(r.invoice_number), status: String(r.status), fromAutoCount: fromAutoCount(r) } : null;
  };
  return { ok: true, duplicate: pick('ap_invoices', api.data ?? []) ?? pick('purchase_invoices', pi.data ?? []) };
}

export function duplicateBillRefusal(ref: unknown, dup: DuplicateBill) {
  return {
    error: 'duplicate_supplier_bill',
    message: `This supplier's bill ${String(ref).trim()} is already booked as ${dup.invoiceNumber} (${dup.status})${dup.fromAutoCount ? ', brought from AutoCount' : ''}. Open that one, or cancel it first if it is wrong.`,
    existing: dup,
  };
}
