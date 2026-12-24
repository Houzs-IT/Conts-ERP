import type { Env } from '../types';
import { erpLineIdsOf, shouldRebuild, type AcRetiredLine } from './ac-line-gone';
import {
  ItemCodeError,
  resolveAcItemCode,
  type AcItemIndex,
} from './autocount-item-code';
import {
  AC_DESC2_MAX,
  collapseSofaLines,
  type CollapsedLine,
  type SofaRefusal,
} from './autocount-sofa-collapse';
import {
  SO_PROCESSING_DATE_AC_UDF,
  SO_PROCESSING_DATE_COLUMN,
} from '../scm/shared/so-processing-date';
import { buildVariantSummary } from '../scm/shared/variant-summary';
import { abbreviateDesc2 } from './autocount-desc2-abbrev';

export const AC_DEBTOR_CODE = '300-C002';

export {
  AGENT_MAP,
  LOCATION_MAP,
  VENUE_MAP,
  BRANDING_MAP,
} from './autocount-master-maps';
import {
  AGENT_MAP,
  LOCATION_MAP,
  VENUE_MAP,
  BRANDING_MAP,
} from './autocount-master-maps';

const norm = (s: string | null | undefined): string =>
  String(s ?? '').toUpperCase().replace(/\s+/g, ' ').trim();

import { tidy, soInvoiceAddress } from './autocount-address-fit';
import { poSupplierDateUdf, poSourceSoUdf, type PoSupplierDates } from './autocount-po-supplier-dates';
export { AC_ADDRESS_LINE_MAX, AC_ADDRESS_LINES, fitAddressLines, tidy, soInvoiceAddress } from './autocount-address-fit';


/**
 * The ACCOUNT BOOK'S OWN SPELLING of a value it already knows — or null.
 *
 * NULL MEANS "THE BOOK HAS NEVER HEARD OF THIS". It does not mean "no value",
 * and it is never a safe thing to send: on `Agent` and `SalesLocation` a null
 * reaches AcSyncService as a present-but-null key, `Str()` turns it into `""`,
 * the property is assigned unconditionally and `""` is not a row in
 * `dbo.SalesAgent` / `dbo.Location`, so the WHOLE document dies on a foreign
 * key. On the `BRANDING` / `VENUE` UDFs the null is dropped by `udf()` and the
 * field silently never reaches the book at all.
 *
 * This function used to be called `mapOrPassthrough`, and the name was the
 * trap: it passes through only a value that is ALREADY canonical, and returns
 * null for everything else. Four fields were composed on the strength of that
 * name (audit 2026-08-14, findings 1/3/5/6). Use `bookSpellingOrOwn` wherever
 * the ERP's own value is a legitimate thing to send.
 */
export function bookSpelling(
  value: string | null | undefined,
  map: Record<string, string>,
): string | null {
  const k = norm(value);
  if (!k) return null;
  if (map[k]) return map[k];
  for (const v of Object.values(map)) if (norm(v) === k) return v;
  return null;
}

export function bookSpellingOrOwn(
  value: string | null | undefined,
  map: Record<string, string>,
): string | null {
  const own = tidy(value);
  if (!own) return null;
  return bookSpelling(own, map) ?? own;
}

const price = (centi: number | null | undefined): number => Math.round(centi ?? 0) / 100;

export interface ErpSoHeader {
  doc_no: string;
  so_date: string | null;
  debtor_name: string | null;
  agent: string | null;
  sales_location: string | null;
  branding: string | null;
  venue: string | null;
  address1: string | null;
  address2: string | null;
  address3: string | null;
  address4: string | null;
  city: string | null;
  postcode: string | null;
  customer_state: string | null;
  phone: string | null;
  emergency_contact_phone: string | null;
  ref: string | null;
  customer_so_no: string | null;
  processing_date?: string | null;
  customer_delivery_date?: string | null;
  linked_ac_docno?: string | null;
}

export interface ErpPoHeader extends PoSupplierDates {
  po_number: string;
  po_date: string | null;
  creditor_code: string | null;
  creditor_name: string | null;
  agent: string | null;
  ref: string | null;
  source_so_no: string | null;
  notes: string | null;
  purchase_location: string | null;
  linked_ac_docno?: string | null;
}

export interface ErpLine {
  id?: string | null;
  item_code: string;
  item_group?: string | null;
  branding?: string | null;
  description: string | null;
  description2?: string | null;
  qty: number;
  unit_price_sen: number;
  location?: string | null;
  delivery_date?: string | null;
  variants?: Record<string, unknown> | null;
  linked_ac_dtlkey?: number | string | null;
  cancelled?: boolean | null;
  line_no?: number | null;
}

export type { AcLineGoneReason, AcRetiredLine } from './ac-line-gone';

export interface AcDetail {
  ItemCode: string;
  Description: string | null;
  Desc2: string | null;
  Qty: number;
  UnitPrice: number;
  Location?: string | null;
  DeliveryDate?: string | null;
}

export interface AcCreateSoPayload {
  DocNo: string;
  DocDate: string | null;
  DebtorCode: string;
  DebtorName: string | null;
  Agent: string | null;
  SalesLocation: string | null;
  Ref: string | null;
  Phone: string | null;
  DeliverPhone1: string | null;
  Attention: string | null;
  InvAddr1: string | null;
  InvAddr2: string | null;
  InvAddr3: string | null;
  InvAddr4: string | null;
  SalesExemptionExpiryDate: string | null;
  UDF: Record<string, string>;
  Details: AcDetail[];
}

export interface AcCreatePoPayload {
  DocNo: string;
  DocDate: string | null;
  CreditorCode: string | null;
  CreditorName: string | null;
  Agent: string | null;
  Ref: string | null;
  Description: string | null;
  PurchaseLocation?: string;
  UDF: Record<string, string>;
  Details: AcDetail[];
}

export interface AcConvertPayload {
  FromDocNo: string;
  DtlKeys?: number[];
  DocDate?: string | null;
  Ref?: string | null;
  Description?: string | null;
  SupplierDONo?: string | null;
  SupplierInvoiceNo?: string | null;
}

export interface AcCancelPayload {
  DocType: AcDocType;
  DocNo: string;
}

export type AcDocType = 'SO' | 'PO' | 'DO' | 'GR' | 'IV' | 'PI';

export type AcEditLine =
  | (AcDetail & { DtlKey?: number })
  | (AcRetiredLine & { Retire: true });

export interface AcEditPayload {
  DocType: AcDocType;
  DocNo: string;
  Rebuild?: true;
  Header: Record<string, string | null | Record<string, string>>;
  Lines: AcEditLine[];
}

import { parseCreatedLines, type AcCreatedLine } from './autocount-created-lines';
export { parseCreatedLines, type AcCreatedLine } from './autocount-created-lines';

/**
 * Thrown when an edit cannot be expressed without risking a duplicate line in
 * the live account book. Carries no document data — the message is what an
 * operator reads off the outbox row.
 */
export class KeylessLineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KeylessLineError';
  }
}

export interface ComposeOptions {
  /**
   * AN EDIT DOES NOT SEND AN ITEMCODE FOR A LINE THE BOOK ALREADY HOLDS, so it
   * must not refuse one it cannot resolve.
   *
   * `composeEdit` strips `ItemCode` from every keyed line — AUTOCOUNT OWNS THE
   * ITEM ON A LINE IT ALREADY HOLDS, the owner's rule of 2026-08-13 — and then
   * asked `composeDetails` to resolve that code first anyway. So an edit to
   * HC-PO-006690 was refused for `DIVAN ONLY-(Q)` resolving to four book items,
   * none under its creditor: a code the payload was never going to carry.
   *
   * `forTransfer` has said exactly this since it was written ("A TRANSFER KEEPS
   * THE LINE. The ItemCode below is never sent"). This is the same statement for
   * the edit path, and it is deliberately NOT folded into `forTransfer`: a
   * transfer sends four fields, an edit sends the line.
   *
   * KEYED LINES ONLY. A keyless line on an edit is APPENDED and does carry its
   * ItemCode, so it must still resolve or be refused — and a REBUILD puts every
   * ItemCode back, so it must refuse too. Both are checked at the use site.
   */
  keyedLinesKeepTheBooksItem?: boolean;
  rebuild?: boolean;
  rebuildBlocked?: string;
  supplierCode?: string | null;
  itemIndex?: AcItemIndex;
  defaultLocation?: string | null;
  requireLocation?: boolean;
  forTransfer?: boolean;
  bindings?: Map<string, string> | null;
  newLineIds?: Set<string>;
}

export class SofaCollapseError extends Error {
  readonly refusals: readonly SofaRefusal[];
  constructor(refusals: SofaRefusal[]) {
    super(
      `${refusals.length} sofa build(s) cannot be written to AutoCount faithfully: `
      + refusals.map((r) => r.reason).join('; '),
    );
    this.name = 'SofaCollapseError';
    this.refusals = refusals;
  }
}

export class MissingLocationError extends Error {
  readonly lines: ReadonlyArray<{ index: number; itemCode: string }>;
  constructor(lines: Array<{ index: number; itemCode: string }>) {
    super(
      `${lines.length} line(s) carry no stock location and none can be inherited from the `
      + `document: ${lines.map((l) => `${l.index + 1} (${l.itemCode})`).join(', ')}. `
      + 'AutoCount rejects a document line whose Location is not in dbo.Location, and an '
      + 'absent key reaches it as the empty string — so this create would fail on '
      + 'FK_SODTL_Location. Set the warehouse on the line, or the sales location on the '
      + 'document, then save again.',
    );
    this.name = 'MissingLocationError';
    this.lines = lines;
  }
}

export class MissingAgentError extends Error {
  readonly agentText: string | null;
  constructor(agentText: string | null) {
    const saw = agentText && agentText.trim()
      ? `\`agent\` holds "${agentText.trim()}", which is neither an AutoCount sales agent nor a `
        + 'name this ERP can vouch for, and no salesperson is linked to the order'
      : 'the order names no salesperson at all — `agent` is blank and `salesperson_id` is empty';
    super(
      `This sales order cannot name an AutoCount sales agent: ${saw}. AutoCount rejects a sales `
      + 'order whose Agent is not in dbo.SalesAgent, and an absent Agent reaches it as the empty '
      + 'string — so this create would fail on FK_SO_SalesAgent, which is exactly what the live '
      + 'book answered on 2026-08-13. Assign a salesperson on the order, then re-queue it.',
    );
    this.name = 'MissingAgentError';
    this.agentText = agentText;
  }
}

export class MissingSalesLocationError extends Error {
  constructor(docNo: string) {
    super(
      `Sales order ${docNo} names no stock location and has no live line to take one from. `
      + 'AutoCount assigns the document\'s SalesLocation unconditionally and rejects one that is '
      + 'not in dbo.Location, so this create would fail on FK_SO_SalesLocation. Set the sales '
      + 'location on the order, or add a line carrying a warehouse, then re-queue it.',
    );
    this.name = 'MissingSalesLocationError';
  }
}

export class MissingCreditorError extends Error {
  constructor(poNumber: string) {
    super(
      `Purchase order ${poNumber} names no AutoCount creditor: its supplier has no code in `
      + '`scm.suppliers.code`, or the order has no supplier at all. AutoCount rejects a purchase '
      + 'order whose CreditorCode is not in dbo.Creditor, and an absent code reaches it as the '
      + 'empty string — so this create would fail on FK_PO_Creditor. Give the supplier a code, '
      + 'then re-queue the order.',
    );
    this.name = 'MissingCreditorError';
  }
}

/**
 * A /so-to-po whose source keys and cost lines do not line up is REFUSED.
 *
 * `composeSoToPo` zips them by index — the Nth key gets the Nth cost — and the
 * two lists are built by different code from different rows: `poTransferShape`
 * counts ERP purchase-order lines, `composeDetails` COLLAPSES a sofa build into
 * a single AutoCount line (divergence D9).
 *
 * THE CASE THAT REACHES IT IS THE MIXED ONE, and `collapseSofaLines` calls it
 * "the dangerous one" itself. A build whose compartments carry NO DtlKeys is
 * passed through and one whose keys are ALL DISTINCT is left separate — either
 * way the counts match. MIXED keys mean the account book holds the build folded
 * while the ERP's record of that is incomplete, so the compartments fold to one
 * line while the transfer still names one source key per ERP row.
 *
 * Nothing downstream catches it. `SoToPo`'s own guard compares the lines it
 * CREATED against `DtlKeys` (AcSyncService.cs:2382-2384), so a short `Details`
 * passes it and simply leaves the tail lines carrying the CUSTOMER's price
 * instead of the supplier's cost — a purchase order that saves, looks right,
 * and pays the wrong number. Refusing composes nothing and writes a readable
 * outbox row instead.
 */
export class AcSoToPoAlignmentError extends Error {
  constructor(poNumber: string, keys: number, details: number) {
    super(
      `Purchase order ${poNumber} cannot be transferred from its sales order: it names ${keys} `
      + `source line(s) but composes ${details} cost line(s), and the two are matched by position. `
      + 'This is what a collapsed sofa build looks like from here — several ERP rows become one '
      + 'AutoCount line while the transfer still names one key per row. The order can still be '
      + 'sent as a plain create; nothing has been written to the account book.',
    );
    this.name = 'AcSoToPoAlignmentError';
  }
}

export function resolveAcAgent(
  agent: string | null | undefined,
  salespersonName: string | null,
): string | null {
  const mapped = bookSpelling(agent, AGENT_MAP);
  if (mapped) return mapped;
  const name = (salespersonName ?? '').trim();
  if (!name) return null;
  return bookSpelling(name, AGENT_MAP) ?? name;
}

export const AC_PURCHASE_AGENT = 'OTHERS';

/**
 * The order's reference, as AutoCount's `Ref`.
 *
 * NOT `ToPONo`. That UDF is the book's "PO Doc No." (its EventLog label). The
 * office plug-in writes there the numbers of the purchase orders made from the
 * order, ", "-separated, and keeps the reference in `Ref`. Composing the
 * reference into `ToPONo` overwrote 92 PO numbers and filled 376 blank ones
 * between 2026-09-07 and 09-15, and ERP-made orders reached the book with `Ref`
 * blank (docs/bugs/0926-the-order-s-reference-was-written-into-autocount-s-po-doc-no.md).
 *
 * `ref` first, `customer_so_no` as the fallback: the precedence of owner ruling
 * #2429 and of the screens' `customerRefOf`. An ERP-made order has only
 * `customer_so_no` (75 of 77 filled, `ref` on none); a carried-over one holds
 * the book's Ref in both. `unknown` so a typed header and a bare PostgREST row
 * both pass without a cast.
 */
export function soReference(h: { customer_so_no?: unknown; ref?: unknown }): string | null {
  return tidy(h.ref) ?? tidy(h.customer_so_no);
}

export function soBranding(
  headerBranding: string | null | undefined,
  lines: ErpLine[],
): string | null {
  const own = tidy(headerBranding);
  if (own) return own;
  for (const l of live(lines)) {
    const b = tidy(l.branding);
    if (b) return b;
  }
  return null;
}


export function soSalesLocation(
  salesLocation: string | null | undefined,
  details: AcDetail[],
): string | null {
  const own = bookSpellingOrOwn(salesLocation, LOCATION_MAP);
  if (own) return own;
  for (const d of details) {
    const l = tidy(d.Location);
    if (l) return l;
  }
  return null;
}

export { ItemCodeError };

export class Desc2TooLongError extends Error {
  readonly lines: ReadonlyArray<{ index: number; itemCode: string; length: number }>;
  constructor(lines: Array<{ index: number; itemCode: string; length: number }>) {
    super(
      `${lines.length} line(s) carry a Description 2 longer than AutoCount's ${AC_DESC2_MAX} `
      + `characters: ${lines.map((l) => `${l.index + 1} (${l.itemCode}, ${l.length})`).join(', ')}. `
      + 'AutoCount stores SODTL.Desc2 / PODTL.Desc2 as nvarchar(100) and refuses the whole '
      + 'document rather than truncating, and a truncated specification is a wrong instruction '
      + 'to the factory. Shorten the special order or the colour text on that line, then save again.',
    );
    this.name = 'Desc2TooLongError';
    this.lines = lines;
  }
}

export function composeDescription2(line: ErpLine): string | null {
  const stored = line.description2 && line.description2.trim();
  const text = stored || buildVariantSummary(line.item_group ?? null, line.variants ?? null);
  if (!text) return null;
  /* Shortened HERE and never in the data: `variants.specials` is priced by NAME
     and a rename drops the surcharge — autocount-desc2-abbrev.ts has the trace.
     A text that already fits comes back unchanged. */
  return abbreviateDesc2(text, AC_DESC2_MAX);
}

export function composeDetails(
  lines: ErpLine[],
  opts: ComposeOptions = {},
): { details: AcDetail[]; collapsed: CollapsedLine[] } {
  const { lines: collapsed, refusals } = collapseSofaLines(lines);
  if (refusals.length) throw new SofaCollapseError(refusals);

  const failures: Array<{ index: number; erpItemCode: string; detail: string }> = [];
  const locationless: Array<{ index: number; itemCode: string }> = [];
  const overlong: Array<{ index: number; itemCode: string; length: number }> = [];
  const details: AcDetail[] = [];
  collapsed.forEach((l, i) => {
    const r = resolveAcItemCode(l.item_code, {
      supplierCode: opts.supplierCode ?? null,
      index: opts.itemIndex,
      bindings: opts.bindings ?? null,
    });
    const keyed = l.linked_ac_dtlkey != null && String(l.linked_ac_dtlkey) !== '';
    const codeWillBeSent = !opts.forTransfer
      && !(opts.keyedLinesKeepTheBooksItem && keyed && !opts.rebuild);
    if (!r.ok && codeWillBeSent) {
      failures.push({ index: i, erpItemCode: l.item_code, detail: r.detail });
      return;
    }
    const acItemCode = r.ok ? r.acItemCode : l.item_code;
    const raw = l.location ?? opts.defaultLocation ?? null;
    const location = bookSpellingOrOwn(raw, LOCATION_MAP);
    if (!location && opts.requireLocation) {
      locationless.push({ index: i, itemCode: acItemCode });
      return;
    }
    const desc2 = composeDescription2(l as ErpLine);
    if (desc2 && desc2.length > AC_DESC2_MAX) {
      overlong.push({ index: i, itemCode: acItemCode, length: desc2.length });
      return;
    }
    const d: AcDetail = {
      ItemCode: acItemCode,
      Description: l.description ?? null,
      Desc2: desc2,
      Qty: Number(l.qty) || 0,
      UnitPrice: price(l.unit_price_sen),
    };
    /* A KEY THE ERP DOES NOT OWN IS OMITTED, NOT SENT AS NULL.
     *
     * AcSyncService's line loop is ContainsKey-gated (AcSyncService.cs:538-543)
     * and its Str helper turns a present-but-null key into the empty string
     * (:571). So {"Location": null} does not mean "leave it alone" — it means
     * d.Location = "", blanking the value the account book owns. SO_ITEM_COLS
     * and PO_ITEM_COLS select no `location`, so emitting the key unconditionally
     * wiped the stock location off every line of every edited document. */
    if (location) d.Location = location;
    d.DeliveryDate = l.delivery_date ?? null;
    details.push(d);
  });
  if (failures.length) throw new ItemCodeError(failures);
  if (locationless.length) throw new MissingLocationError(locationless);
  if (overlong.length) throw new Desc2TooLongError(overlong);

  return { details, collapsed };
}

/**
 * A cancelled line has no place on a document being CREATED.
 *
 * On the edit path a cancelled line is sent as a retirement, because AutoCount
 * already holds it. On a create AutoCount holds nothing yet, so the only honest
 * rendering of a line the ERP has written off is its absence — sending it would
 * put a live, outstanding, transferable line into a brand-new account-book
 * document for goods nobody is going to deliver.
 */
export const live = (lines: ErpLine[]): ErpLine[] => lines.filter((l) => l.cancelled !== true);

function udf(entries: Record<string, string | null>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries)) if (v) out[k] = v;
  return out;
}

export function acUdfDate(v: string | null | undefined): string | null {
  if (!v) return null;
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/.exec(String(v).trim());
  return m ? m[1] : null;
}

/**
 * A sen amount on its way into AutoCount's numeric `UDF_BALANCE`, as the
 * decimal string every other UDF is sent as.
 *
 * ZERO IS A VALUE, NOT AN ABSENCE, and this is the one place that matters:
 * `udf()` drops a falsy entry, so the amount has to arrive as `"0.00"` rather
 * than as `0` or `null` — otherwise a fully-paid order silently keeps whatever
 * balance the account book last held, which is the exact staleness this field
 * exists to remove. `null` means the ERP could not compute one at all.
 *
 * Sent as a STRING because `ApplyUdf` stringifies every UDF value it is given
 * (`kv.Value.ToString()`), so the type is not ours to choose from here. That is
 * the same path `PDate` already takes into `SO.UDF_PDate`, which is a date
 * column — so a typed UDF column taking a string is the established shape in
 * this book, not a new bet. It is not PROVEN, and it cannot fail loudly: every
 * UDF write is wrapped in the service's exception-swallowing `Set()`. What
 * settles it is one document and one look at `SO.UDF_BALANCE` for that DocNo.
 */
export function acUdfMoney(centi: number | null | undefined): string | null {
  if (centi == null || !Number.isFinite(centi)) return null;
  return (Math.round(centi) / 100).toFixed(2);
}

export interface ErpPaymentRef {
  account_sheet: string | null;
  approval_code: string | null;
}

const PAYEMENT_DELIMITERS = /[()/]/g;

const cleanPayemenPart = (v: string | null | undefined): string | null => {
  const s = String(v ?? '').replace(PAYEMENT_DELIMITERS, ' ').replace(/\s+/g, ' ').trim();
  return s || null;
};

/**
 * The `PAYEMENT` UDF — where the account sheet and the approval code go back.
 *
 * THE CUTOVER READ THIS FIELD AND NOTHING EVER WROTE IT BACK.
 * `import-ac-outstanding-so.mjs` filled `mfg_sales_order_payments.account_sheet`
 * and `.approval_code` from `SO.UDF_PAYEMENT` on 13,015 headers; the write-back
 * sent five UDFs and not this one, so an ERP-recorded payment reference reached
 * the account book nowhere. The owner's rule is that whatever the cutover
 * extracted must go back.
 *
 * THE FORMAT IS NOT MINE TO CHOOSE. It is whatever `parsePayment` reads, and
 * that function is the one the cutover actually ran, so it is the
 * specification. It lives beside its inverse in
 * `backend/scripts/lib/ac-payment-udf.mjs`, and
 * `autocountPaymentUdf.roundtrip.test.ts` composes with THIS function and
 * parses with THAT one — a format written in one place and read in another is
 * how the two stop agreeing, and this field is free text with no schema to
 * catch it.
 *
 * Returns null when there is nothing to say, so `udf()` drops the key. Omitting
 * is not sending a blank: `Str` turns a present-null into `""`, which would
 * ERASE the cutover's own text on an order whose payments predate the ERP.
 */
export const AC_PAYEMENT_MAX = 50;

export function composePaymentUdf(payments: readonly ErpPaymentRef[]): string | null {
  const groups: string[] = [];
  for (const p of payments) {
    const acct = cleanPayemenPart(p?.account_sheet);
    const appr = cleanPayemenPart(p?.approval_code);
    if (!acct && !appr) continue;
    groups.push(`(${acct ?? ''}/${appr ?? ''})`);
  }
  if (!groups.length) return null;
  const spaced = groups.join(' ');
  if (spaced.length <= AC_PAYEMENT_MAX) return spaced;
  /* OVER THE FIELD (docs/bugs/0921). AutoCount refuses a longer value and the
     host swallows the refusal, so the field stayed EMPTY: HC-SO-2609-011's three
     payments came to 63 characters and three sends wrote nothing. The book's own
     long texts run the references together and stop at fifty, oldest first, so
     this does the same with WHOLE references, and the parser still reads the
     first pair. A single reference too long for the field is not cut in half:
     nothing is sent and the book keeps what it has. */
  let text = '';
  for (const g of groups) {
    if (text.length + g.length > AC_PAYEMENT_MAX) break;
    text += g;
  }
  return text || null;
}

export function composeCreateSo(
  header: ErpSoHeader,
  lines: ErpLine[],
  salespersonName: string | null,
  /**
   * What the order still owes, in sen — REQUIRED, never optional, because it
   * DECIDES what the account book's `UDF_BALANCE` says about a live customer
   * debt. An optional parameter would let a caller that says nothing keep the
   * old behaviour of never sending it, with no compile error and no failing
   * test (CLAUDE.md, "a parameter that DECIDES something is required").
   *
   * Pass an explicit `null` to state that the ERP has no answer; the key is
   * then omitted and the book keeps its own. The computation is
   * `soOutstandingSen` in `scm/shared/so-outstanding.ts` and the payments
   * read lives beside the other header reads in `scm/lib/autocount-outbox.ts`,
   * the same division `withLocations` and `readSalespersonName` draw.
   */
  outstandingSen: number | null,
  /**
   * The payment references this order carries, oldest first — REQUIRED, never
   * optional, for the same reason as the two above: it DECIDES what the account
   * book's `PAYEMENT` field says, and a caller that says nothing would keep the
   * old behaviour of never sending it with no compile error. Pass an empty
   * array to state that the ERP has no references; the key is then omitted and
   * the book keeps whatever the cutover left there.
   */
  paymentRefs: readonly ErpPaymentRef[],
  opts: ComposeOptions = {},
): AcCreateSoPayload {
  const agent = resolveAcAgent(header.agent, salespersonName);
  if (!agent) throw new MissingAgentError(header.agent ?? null);
  const details = composeDetails(live(lines), {
    ...opts,
    defaultLocation: opts.defaultLocation ?? header.sales_location,
    requireLocation: true,
  }).details;
  const salesLocation = soSalesLocation(header.sales_location, details);
  if (!salesLocation) throw new MissingSalesLocationError(header.doc_no);
  return {
    DocNo: header.doc_no,
    DocDate: header.so_date,
    DebtorCode: AC_DEBTOR_CODE,
    DebtorName: header.debtor_name,
    Agent: agent,
    SalesLocation: salesLocation,
    Ref: soReference(header),
    Phone: header.phone,
    DeliverPhone1: tidy(header.emergency_contact_phone),
    Attention: header.debtor_name,
    ...soInvoiceAddress(header),
    UDF: udf({
      BRANDING: bookSpellingOrOwn(soBranding(header.branding, lines), BRANDING_MAP),
      VENUE: bookSpellingOrOwn(header.venue, VENUE_MAP),
      [SO_PROCESSING_DATE_AC_UDF]: acUdfDate(header.processing_date),
      BALANCE: acUdfMoney(outstandingSen),
      PAYEMENT: composePaymentUdf(paymentRefs),
    }),
    SalesExemptionExpiryDate: acUdfDate(header.customer_delivery_date),
    Details: details,
  };
}

export function composeCreatePo(
  header: ErpPoHeader,
  lines: ErpLine[],
  opts: ComposeOptions = {},
): AcCreatePoPayload {
  const creditorCode = tidy(header.creditor_code);
  if (!creditorCode) throw new MissingCreditorError(header.po_number);
  const purchaseLocation = bookSpellingOrOwn(header.purchase_location, LOCATION_MAP);
  return {
    DocNo: header.po_number,
    DocDate: header.po_date,
    CreditorCode: creditorCode,
    CreditorName: header.creditor_name,
    Agent: tidy(header.agent) ?? AC_PURCHASE_AGENT,
    Ref: header.ref,
    Description: header.notes,
    ...(purchaseLocation ? { PurchaseLocation: purchaseLocation } : {}),
    UDF: { ...poSupplierDateUdf(header), ...poSourceSoUdf(header) },
    Details: composeDetails(live(lines), {
      supplierCode: opts.supplierCode ?? header.creditor_code ?? null,
      itemIndex: opts.itemIndex,
      bindings: opts.bindings,
      defaultLocation: opts.defaultLocation ?? purchaseLocation,
      requireLocation: true,
      forTransfer: opts.forTransfer,
    }).details,
  };
}

/**
 * An edit payload. Lines that carry an AutoCount DtlKey UPDATE that same line.
 *
 * A LINE WITHOUT A KEY IS REFUSED, and the whole edit with it.
 *
 * The obvious reading of a keyless line — "this one is new, append it" — is the
 * bug. AcSyncService's /edit acted on exactly that reading and called
 * AddDetail(). Measured against production on 2026-08-11, BEFORE the backfill:
 * 0 of 13,907 SO lines and 0 of 864 PO lines on AutoCount-linked documents
 * carried a DtlKey. Every line was keyless, so "append the new one" meant
 * appending a SECOND COPY OF EVERY LINE into a live licensed account book. On a
 * purchase order those copies are permanent — PurchaseOrder exposes neither
 * DeleteDetail nor any line-level Cancelled in the 2.2 SDK.
 *
 * Refusing costs a visible skipped outbox row and one document that does not
 * sync. Appending costs an account book nobody can repair.
 *
 * AcSyncService carries the SAME refusal (see its Edit()), so a service binary
 * that has not been rebuilt yet is also safe. This copy exists so the request is
 * never even sent.
 *
 * A GENUINELY NEW LINE IS THE EXCEPTION, DECLARED and never inferred: the route
 * that inserted the row names it (`newLineIds`), believed only when every OTHER
 * line already carries a key. Those go out `IsNewLine`, which AcSyncService turns
 * into AddDetail(). SO 2026-08-11, PO 2026-08-31 — this said "nothing sets it
 * yet" for the twenty days between them. docs/modules/autocount-writeback.md.
 *
 * LINE REMOVAL — CORRECTED 2026-09-02 (0608). This said removal is ALWAYS a
 * retirement. It is not: a HARD-DELETED line changes the line SET, which
 * rebuilds the document, so the cleared book never carries it. `Retire: true`
 * (Qty = 0, Transferable = false, an `[ERP-CANCELLED]` Desc2 marker) is now for
 * the other case only — a line the ERP still HAS and has cancelled, which must
 * stay visible. Either way it is never an OMISSION: /edit applies only the lines
 * it is GIVEN, so a line simply left out would stay live and transferable.
 *
 * A CANCELLED LINE WITH NO KEY IS REFUSED like any other keyless line, and for
 * a sharper reason: it means the ERP wants a line retired in the account book
 * and cannot name which one. Dropping it would be a silent divergence — the
 * exact failure mode this whole path exists to avoid.
 */
export function composeEdit(
  docType: AcDocType,
  docNo: string,
  header: Record<string, string | null | Record<string, string>>,
  lines: ErpLine[],
  opts: ComposeOptions = {},
  retired: AcRetiredLine[] = [],
): AcEditPayload {
  const effOpts: ComposeOptions = {
    ...opts,
    rebuild: shouldRebuild(opts, docType, retired),
    keyedLinesKeepTheBooksItem: true,
  };
  const { details, collapsed } = composeDetails(lines, effOpts);
  /* The key is read off the COLLAPSED line, not the ERP line. One AutoCount
     line has one DtlKey, and a sofa build's compartments only carry line
     identity when every one of them holds the same key — anything else
     collapses to null here and is refused below, which is the whole point. */
  /* A build is RETIRED only when every compartment behind it is cancelled.
     AutoCount holds one line for the whole build, so "half retired" has no
     shape there; some-but-not-all is ambiguous and is refused rather than
     guessed — the same rule the collapse itself runs under. */
  const cancelledOf = (i: number): boolean | 'partial' => {
    const src = collapsed[i].sourceIndexes;
    const n = src.filter((ix) => lines[ix]?.cancelled === true).length;
    if (n === 0) return false;
    return n === src.length ? true : 'partial';
  };
  const partial: SofaRefusal[] = [];
  const keyed: AcEditLine[] = details.map((d, i) => {
    const key = collapsed[i].linked_ac_dtlkey;
    const n = key == null ? null : Number(key);
    const dtlKey = n != null && Number.isFinite(n) ? n : undefined;
    const cancelled = cancelledOf(i);
    if (cancelled === 'partial') {
      partial.push({
        sourceIndexes: collapsed[i].sourceIndexes,
        itemCodes: collapsed[i].sourceIndexes.map((ix) => lines[ix]?.item_code ?? ''),
        reason:
          `${d.ItemCode}: some compartments of this build are cancelled and some are not. `
          + 'AutoCount holds ONE line for the whole build, so there is no shape for a partial '
          + 'retirement — cancel the rest of the build, or reinstate them.',
      });
    }
    if (cancelled === true && dtlKey != null) {
      const line: AcRetiredLine & { Retire: true } = {
        DtlKey: dtlKey, ItemCode: d.ItemCode, Retire: true,
      };
      if (d.Desc2 != null) line.Desc2 = d.Desc2;
      return line;
    }
    if (dtlKey == null) return (effOpts.rebuild ? { ...d, ErpLineIds: erpLineIdsOf(collapsed[i].sourceIndexes, lines) } : d) as AcEditLine;
    /* AUTOCOUNT OWNS THE ITEM ON A LINE IT ALREADY HOLDS — the same rule
     * Location runs under, applied to the item itself. Owner 2026-08-13: an
     * edit to an order that came in through the API changes its Description 2,
     * never its SKU.
     *
     * The ERP's answer for these codes is a POLICY, not a reading of the book.
     * A sales order does not know the brand, so four sofa models resolve to one
     * canonical item — right for a new order, wrong for the 194 real lines the
     * book already holds under the two brand items the cutover collapsed. An
     * edit that sent the canonical code would move every one of them, silently,
     * in a licensed ledger.
     *
     * Swapping the product on a line still propagates, because that is a DELETE
     * plus an ADD: the removed row arrives in `retired` and is zeroed, and the
     * added row has no DtlKey, so it keeps its ItemCode and is appended. Only
     * an in-place item change on a line the book owns is dropped, and the ERP
     * has no such operation. */
    const { ItemCode: acItemCode, ...rest } = d;
    if (rest.DeliveryDate == null) delete rest.DeliveryDate;
    return { ...rest, ...(effOpts.rebuild ? { ItemCode: acItemCode, ErpLineIds: erpLineIdsOf(collapsed[i].sourceIndexes, lines) } : {}), DtlKey: dtlKey } as AcEditLine;
  });

  if (partial.length) throw new SofaCollapseError(partial);

  const keyless: number[] = [];
  keyed.forEach((d, i) => { if (d.DtlKey == null) keyless.push(i); });

  /* ADDING A LINE to a document AutoCount already has.
   *
   * A keyless line has two possible meanings and they are opposite: it is a
   * line the operator just added, or it is a legacy line whose key was never
   * backfilled. Guess "new" and the second case appends a SECOND COPY of a line
   * that is already in a live account book — permanently, on a purchase order.
   * So the ERP is not allowed to infer it. It has to be TOLD, by the route that
   * did the adding, and even then only when the rest of the document proves the
   * backfill is complete.
   *
   * Both halves are required: (1) the caller named this ERP row as one it just
   * inserted, and (2) EVERY OTHER line already carries a key — which is what
   * makes (1) safe to believe, because a document with other keyless lines has
   * not been backfilled and nothing on it can vouch for this one. */
  const declaredNew = effOpts.newLineIds ?? null;
  if (declaredNew && declaredNew.size && keyless.length) {
    const isDeclared = (i: number) => {
      const id = collapsed[i].sourceIndexes
        .map((ix) => lines[ix]?.id)
        .find((v) => v != null);
      return id != null && declaredNew.has(String(id));
    };
    if (keyless.every(isDeclared)) {
      for (const i of keyless) {
        const d = keyed[i] as AcDetail & { IsNewLine?: true; ErpLineIds?: string[] };
        d.IsNewLine = true;
        const ids = collapsed[i].sourceIndexes.map((ix) => lines[ix]?.id)
          .filter((v): v is string => typeof v === 'string' && v.length > 0);
        if (ids.length) d.ErpLineIds = ids;
      }
      keyless.length = 0;
    }
  }

  if (keyless.length) {
    const which = keyless
      .map((i) => `${i + 1} (${keyed[i].ItemCode || 'no item code'}${cancelledOf(i) === true ? ', cancelled' : ''})`)
      .join(', ');
    if (effOpts.rebuild) return { DocType: docType, DocNo: docNo, Header: header, Lines: keyed, Rebuild: true };
    const anyCancelled = keyless.some((i) => cancelledOf(i) === true);
    throw new KeylessLineError(
      `${docType} ${docNo}: ${keyless.length} of ${keyed.length} line(s) carry no AutoCount `
      + `DtlKey — line(s) ${which}. `
      + (anyCancelled
        ? 'A cancelled line with no key cannot be retired in AutoCount, and a live one would be '
          + 'appended as a duplicate. '
        : 'Sending this edit would append duplicate lines to the live account book, and on a PO a '
          + 'duplicate cannot be removed. ')
      + 'Backfill scm.*_items.linked_ac_dtlkey for this document, then save it again.',
    );
  }

  const present = new Set(keyed.map((d) => d.DtlKey).filter((k): k is number => k != null));
  for (const r of retired) {
    if (!Number.isFinite(r.DtlKey) || present.has(r.DtlKey)) continue;
    present.add(r.DtlKey);
    keyed.push({ ...r, Retire: true });
  }

  return { DocType: docType, DocNo: docNo, Header: header, Lines: keyed, ...(effOpts.rebuild ? { Rebuild: true as const } : {}) };
}

export const AC_ROUTE = {
  create_so: '/create-so',
  create_po: '/create-po',
  so_to_do: '/so-to-do',
  so_to_po: '/so-to-po',
  po_to_gr: '/po-to-gr',
  do_to_iv: '/do-to-iv',
  gr_to_pi: '/gr-to-pi',
  cancel: '/cancel',
  edit: '/edit',
  ensure_masters: '/ensure-masters',
  health: '/health',
} as const;

export type AcOp = keyof typeof AC_ROUTE;

export interface AcMasterMismatch {
  master: string;
  erp: string;
  book: string;
}

export interface AcCallResult {
  ok: boolean;
  status: number;
  docNo: string | null;
  lines: AcCreatedLine[];
  error: string | null;
  mismatches: AcMasterMismatch[];
  body: Record<string, unknown> | null;
  retryable: boolean;
}

export function parseAcMismatches(raw: unknown): AcMasterMismatch[] {
  if (!Array.isArray(raw)) return [];
  const out: AcMasterMismatch[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Record<string, unknown>;
    const master = typeof r.master === 'string' ? r.master.trim() : '';
    const erp = typeof r.erp === 'string' ? r.erp.trim() : '';
    const book = typeof r.book === 'string' ? r.book.trim() : '';
    if (!master || !erp || !book) continue;
    out.push({ master, erp, book });
  }
  return out;
}

export function acServiceConfig(env: Env): { url: string; key: string | null } | null {
  const url = (env as unknown as { AC_SYNC_URL?: string }).AC_SYNC_URL;
  if (!url) return null;
  const key = (env as unknown as { AC_SYNC_KEY?: string }).AC_SYNC_KEY ?? null;
  return { url: url.replace(/\/+$/, ''), key };
}

export async function callAcService(
  env: Env,
  op: AcOp,
  payload: unknown,
  fetchImpl: typeof fetch = fetch,
): Promise<AcCallResult> {
  const cfg = acServiceConfig(env);
  if (!cfg) {
    return {
      ok: false, status: 0, docNo: null, lines: [], mismatches: [], body: null,
      error: 'AC_SYNC_URL is not configured', retryable: false,
    };
  }
  let res: Response;
  try {
    res = await fetchImpl(`${cfg.url}${AC_ROUTE[op]}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(cfg.key ? { 'X-API-KEY': cfg.key } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch (e) {
    return {
      ok: false,
      status: 0,
      docNo: null,
      lines: [],
      mismatches: [],
      body: null,
      error: e instanceof Error ? e.message : String(e),
      retryable: true,
    };
  }

  const text = await res.text().catch(() => '');
  let body: { ok?: boolean; docNo?: string; error?: string; lines?: unknown; mismatched?: unknown } = {};
  try { body = text ? JSON.parse(text) : {}; } catch { /* keep the raw text below */ }

  if (res.ok && body.ok !== false) {
    return {
      ok: true,
      status: res.status,
      docNo: body.docNo ?? null,
      lines: parseCreatedLines(body.lines),
      mismatches: parseAcMismatches(body.mismatched),
      body: body as Record<string, unknown>,
      error: null,
      retryable: false,
    };
  }
  /* THE HOST DID NOT ANSWER — say THAT, and do not dress it as a refusal.
   *
   * When the response is not JSON, `body.error` is undefined and the RAW BODY
   * used to become the error string. Cloudflare's edge answers an unreachable
   * origin with `text/plain` containing exactly `error code: 502`, so that
   * string travelled all the way to the operator's screen inside the sentence
   * "masters not opened, document not sent: error code: 502".
   *
   * That sentence is a claim we never checked. The ERP did not ask AutoCount to
   * open anything — the request never reached the machine. Measured 2026-08-23:
   * `curl https://autocount.houzscentury.com/health` returned HTTP 502 with a
   * 16-byte `error code: 502` body in 0.06s, from `server: cloudflare`. It cost
   * a day of looking at AutoCount logins for a fault that was a stopped service
   * behind the tunnel.
   *
   * A GATEWAY status with a non-JSON body means exactly one thing and the
   * message now says it. A gateway status WITH a JSON `error` is the service
   * itself speaking and keeps its own words. */
  const GATEWAY = new Set([502, 503, 504]);
  const unreachable = body.error === undefined && GATEWAY.has(res.status);
  const error = unreachable
    ? `the AutoCount host did not answer (HTTP ${res.status}) — the request never reached it, `
      + 'so nothing was refused and nothing was opened. Check that the sync service is running '
      + 'on that machine; https://autocount.houzscentury.com/health answers 200 when it is.'
    : (body.error ?? (text || `AutoCount service responded ${res.status}`));
  return {
    ok: false,
    status: res.status,
    docNo: null,
    lines: [],
    mismatches: parseAcMismatches(body.mismatched),
    body: (body ?? null) as Record<string, unknown> | null,
    error,
    retryable: res.status >= 500,
  };
}

export const CLEARABLE_SO_HEADER_FIELDS: Readonly<Record<string, string>> = {
  ref: 'Ref',
  customer_so_no: 'Ref',
  phone: 'Phone1',
  emergency_contact_phone: 'DeliverPhone1',
};

export const SO_ADDRESS_FIELDS: readonly string[] = [
  'address1', 'address2', 'address3', 'address4', 'city', 'postcode', 'customer_state',
];

export const CLEARABLE_SO_UDF_FIELDS: Readonly<Record<string, string>> = {
  [SO_PROCESSING_DATE_COLUMN]: SO_PROCESSING_DATE_AC_UDF,
};

export const CLEARABLE_SO_DATE_FIELDS: Readonly<Record<string, string>> = {
  customer_delivery_date: 'SalesExemptionExpiryDate',
};

export function clearedAcKeys(
  touchedFields: readonly string[],
  saved: Record<string, unknown>,
): { header: string[]; udf: string[] } {
  const touched = new Set(touchedFields);
  const isBlank = (col: string) => String(saved[col] ?? '').trim() === '';
  const header: string[] = [];
  for (const [col, key] of Object.entries(CLEARABLE_SO_HEADER_FIELDS)) {
    if (key === 'Ref' && soReference(saved) != null) continue;
    if (touched.has(col) && isBlank(col) && !header.includes(key)) header.push(key);
  }
  for (const [col, key] of Object.entries(CLEARABLE_SO_DATE_FIELDS)) {
    if (touched.has(col) && isBlank(col)) header.push(key);
  }
  if (SO_ADDRESS_FIELDS.some((f) => touched.has(f))) {
    header.push('InvAddr1', 'InvAddr2', 'InvAddr3', 'InvAddr4');
    header.push('DeliverAddr1', 'DeliverAddr2', 'DeliverAddr3', 'DeliverAddr4');
  }
  const udf: string[] = [];
  for (const [col, key] of Object.entries(CLEARABLE_SO_UDF_FIELDS)) {
    if (touched.has(col) && isBlank(col)) udf.push(key);
  }
  return { header, udf };
}

/**
 * The `/so-to-po` payload: THE SAME MASTER A CREATE WOULD SEND, plus which
 * sales lines this purchase order buys and what the ERP agreed to pay for them.
 *
 * IT TAKES THE CREATE PAYLOAD, and that is the whole design. This function used
 * to build a master of its own — `{ DocNo, DtlKeys, Details }` — and every field
 * `composeCreatePo` grew that this one did not was a field that silently
 * vanished the moment `poTransferShape` answered `transfer`. It cost two live
 * failures, each found on a real document and each patched one field at a time:
 *
 *   CreditorCode  host 2026-08-17 09:15  `CreditorCode required for /so-to-po`,
 *                 which AutoCount reported as `FK_PO_DisplayTerm` — the PAYMENT
 *                 TERM's foreign key, because the term is defaulted from the
 *                 supplier and there was no supplier.
 *   DocNo         host 2026-08-17 10:15  the first transfer that ever succeeded
 *                 landed as `PO-009968` while the ERP calls it `HC-PO-2608-001`.
 *
 * After both patches FIVE were still missing — DocDate, Agent, Ref, Description
 * and UDF — and `Description` is `purchase_orders.notes`, which the owner
 * reported wrong on 2026-08-19. `Agent` is the dangerous one: it carries
 * `AC_PURCHASE_AGENT` behind `FK_PO_PurchaseAgent`, the same class of foreign
 * key as the two above.
 *
 * So the master is SPREAD, not re-listed. A field added to `composeCreatePo`
 * reaches a transfer without anyone remembering this function exists, which is
 * the only property that makes a third one-field patch impossible.
 *
 * WHAT A TRANSFER GENUINELY OVERRIDES, and the only thing it may:
 *
 *   `Details`. A create's detail NAMES the item being bought — ItemCode,
 *     Description, Desc2, Qty, UnitPrice — because AutoCount holds no line yet.
 *     A transfer's detail addresses a line AutoCount already made: the SDK's
 *     `AddSOToPOTransferDetail` brought the sales line across, price and all
 *     (AcSyncService.cs:2358), and phase two reopens the saved document and
 *     applies the ERP's COST over the customer's price by `DtlKey`
 *     (:2391-2411). Those four keys — UnitPrice, Qty, Location, DeliveryDate —
 *     are the only ones phase two reads, so they are the only ones sent; a
 *     fifth would be composed, stored, POSTed and dropped by the host, which is
 *     the exact failure this function's history is made of.
 *
 * NOTHING ELSE IS EXCLUDED. `Ref` is carried even though a transfer's is null
 * by construction (`readPoEnqueueShape` puts the source SO numbers in a
 * CREATE's Ref because AutoCount has no DocTransfer link to carry them, and
 * leaves a transfer's alone because it does) — carrying the key costs nothing
 * and excluding it would be a rule someone has to remember.
 *
 * `DtlKeys` and `Details` are index-aligned by construction, and that is
 * ASSERTED rather than assumed: both come from the same purchase order, but
 * `composeDetails` COLLAPSES a sofa build into one AutoCount line (D9) while
 * `poTransferShape` counts ERP rows, so the two can disagree without anything
 * in between noticing. Misaligned, the Nth key would be given the (N+1)th cost.
 * See `AcSoToPoAlignmentError` for which sofa build actually reaches it.
 */
export function composeSoToPo(
  master: AcCreatePoPayload,
  dtlKeys: readonly number[],
  details: readonly AcDetail[],
): Omit<AcCreatePoPayload, 'Details'> & { DtlKeys: number[]; Details: Array<Record<string, unknown>> } {
  if (dtlKeys.length !== details.length) {
    throw new AcSoToPoAlignmentError(master.DocNo, dtlKeys.length, details.length);
  }
  return {
    ...master,
    DtlKeys: [...dtlKeys],
    Details: details.map((d, i) => ({
      DtlKey: dtlKeys[i],
      UnitPrice: d.UnitPrice,
      Qty: d.Qty,
      ...(d.Location != null ? { Location: d.Location } : {}),
      ...(d.DeliveryDate !== undefined ? { DeliveryDate: d.DeliveryDate } : {}),
    })),
  };
}
