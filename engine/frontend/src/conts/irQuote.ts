/* Conts only: New Sales Order filled from a quotation the IR CRM sent over (user, 23 Dec 2026; backend conts/ir-crm).
   Opened as /scm/sales-orders/new?irQuote=<id>. It only fills the form: the order is raised when the person presses
   Create. Pure, except the two calls at the end. */
import { authedFetch, type SaveProblem } from '../vendor/scm/lib/authed-fetch';
import type { SoLineDraft } from '../vendor/scm/components/SoLineCard';
import { applyLayout, EMPTY_CUSTOMER_PROPERTY, layoutFor, type CustomerPropertyValue, type LayoutOption, type ProjectShared } from '../pages/projects/renovation/customerPropertyModel';

export interface IrQuoteLine {
  code: string; quotedCode: string; name: string; description: string; qty: number; uom: string; unitPriceSen: number;
  itemGroup: string; matched: boolean; source: string;
}
export interface IrQuote {
  quoteRef: string; salesperson: string; quoteDate: string;
  customer: { name: string; phone: string; email: string; building: string; unitNo: string; address: string; propertyType: string; builtUpSqft: string; /** Since 31 Dec 2026: a quotation sent before has neither. */ project?: string; layout?: string };
  rooms: Array<{ name: string; lines: IrQuoteLine[] }>; discountSen: number; totalSen: number; note: string;
}
export interface IrQuoteAnswer { quote: IrQuote; soDocNo: string | null }

/** The quotation's one discount shared over its lines by amount, to the sen: the order comes to what was quoted. */
export function shareDiscount(grossSen: readonly number[], discountSen: number): number[] {
  const total = grossSen.reduce((a, b) => a + b, 0);
  if (discountSen <= 0 || total <= 0) return grossSen.map(() => 0);
  let doneGross = 0, doneDiscount = 0;
  return grossSen.map((g) => {
    doneGross += g;
    const upTo = Math.round((discountSen * doneGross) / total);
    const share = upTo - doneDiscount;
    doneDiscount = upTo;
    return share;
  });
}

const money = (sen: number) => `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface IrQuoteSeed {
  lines: Array<SoLineDraft & { rid: string }>; rooms: string[]; lineRoom: Record<string, string>;
  /** By row: what the quotation said for an item with no product here, shown until one is picked. */
  unmatched: Record<string, string>;
  block: Partial<CustomerPropertyValue>; note: string;
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** The quotation's layout as this form keeps one: the list's own by name or by its counts, else a typed name under "Others". */
export function layoutFromQuote(text: string | undefined, layouts: readonly LayoutOption[]): Pick<CustomerPropertyValue, 'layoutLabel' | 'bedrooms' | 'bathrooms'> {
  const label = (text ?? '').trim();
  const [, bedrooms = '', bathrooms = ''] = /^(\d{1,2})\s*bed\w*\s*(\d{1,2})\s*bath\w*$/i.exec(label) ?? [];
  const listed = layouts.find((l) => l.active && same(l.label, label)) ?? (bedrooms ? layoutFor({ layoutLabel: '', bedrooms, bathrooms }, layouts) : null);
  const v = listed ? applyLayout(EMPTY_CUSTOMER_PROPERTY, listed) : { layoutLabel: label, bedrooms, bathrooms };
  return { layoutLabel: v.layoutLabel, bedrooms: v.bedrooms, bathrooms: v.bathrooms };
}

/** What to look for under Project: the name the quotation gives, else its building. */
export const projectSearchOf = (q: IrQuote): string => (q.customer.project ?? '').trim() || q.customer.building.trim();

/** The one project the quotation means: the same name or code, or the same building and unit, and never another customer's
    or another unit's, whose details would replace this customer's. Two that fit, or none: the person picks. */
export function projectOfQuote(q: IrQuote, projects: readonly ProjectShared[]): ProjectShared | null {
  const c = q.customer, named = (c.project ?? '').trim();
  const fits = projects.filter((p) => {
    if (p.customerName.trim() && !same(p.customerName, c.name)) return false;
    if (p.unitNo.trim() && c.unitNo.trim() && !same(p.unitNo, c.unitNo)) return false;
    if (named && (same(p.name, named) || same(p.code, named))) return true;
    return !!c.unitNo.trim() && same(p.unitNo, c.unitNo) && !!p.building.trim() && (same(p.building, c.building) || same(p.building, named));
  });
  return fits.length === 1 ? fits[0]! : null;
}

export function seedFromIrQuote(q: IrQuote, blank: () => SoLineDraft & { rid: string }, propertyTypes: readonly string[], layouts: readonly LayoutOption[] = []): IrQuoteSeed {
  const flat = q.rooms.flatMap((r) => r.lines.map((l) => ({ room: r.name, l })));
  const discounts = shareDiscount(flat.map(({ l }) => Math.round(l.qty * l.unitPriceSen)), q.discountSen);
  const lineRoom: Record<string, string> = {}, unmatched: Record<string, string> = {};
  const lines = flat.map(({ room, l }, i) => {
    const row = blank();
    lineRoom[row.rid] = room;
    if (!l.matched) unmatched[row.rid] = `${l.name} (${l.qty} x ${money(l.unitPriceSen)})`;
    return {
      ...row, itemCode: l.matched ? l.code : '', itemGroup: l.itemGroup || 'others', description: l.name, uom: l.uom || 'UNIT',
      qty: l.qty, unitPriceSen: l.unitPriceSen, priceAuthored: true, discountSen: discounts[i] ?? 0, remark: l.description,
    };
  });
  const c = q.customer;
  const type = propertyTypes.find((t) => t.trim().toLowerCase() === c.propertyType.trim().toLowerCase()) ?? '';
  return {
    lines, rooms: [...new Set(q.rooms.map((r) => r.name))], lineRoom, unmatched,
    block: {
      customerName: c.name, customerPhone: c.phone, customerEmail: c.email, address1: c.address || [c.unitNo, c.building].filter(Boolean).join(', '),
      building: c.building, unitNo: c.unitNo, propertyType: type, builtUpSqft: c.builtUpSqft, ...layoutFromQuote(c.layout, layouts),
    },
    note: [`Quoted in the IR CRM${q.salesperson ? ` by ${q.salesperson}` : ''}${q.quoteDate ? ` on ${q.quoteDate}` : ''}`, q.note].filter(Boolean).join('\n'),
  };
}
export const blockWith = (v: CustomerPropertyValue, p: Partial<CustomerPropertyValue>): CustomerPropertyValue => ({
  ...EMPTY_CUSTOMER_PROPERTY, ...v, ...Object.fromEntries(Object.entries(p).filter(([, x]) => x !== '' && x != null)),
});

/** Items still without a product stop the save: a line with no product is left out of a saved order. */
export function unmatchedProblems(lines: ReadonlyArray<{ rid: string; itemCode: string }>, unmatched: Readonly<Record<string, string>>): SaveProblem[] {
  const left = lines.filter((l) => !l.itemCode.trim() && unmatched[l.rid]);
  return left.length === 0 ? [] : [{
    code: 'ir_quote_line_unpicked', field: 'Line items',
    message: `${left.length} item${left.length === 1 ? '' : 's'} from the quotation ${left.length === 1 ? 'has' : 'have'} no product here. Pick a product for each, or remove it: ${left.map((l) => unmatched[l.rid]).join('; ')}.`,
  }];
}

/** Picking the product for such an item keeps the quoted price: the customer was quoted that, not the list price. */
export function keepQuotedPrice(line: SoLineDraft & { rid: string }, patch: Partial<SoLineDraft>, unmatched: Readonly<Record<string, string>>): Partial<SoLineDraft> {
  if (!unmatched[line.rid] || line.itemCode.trim() || !patch.itemCode?.trim()) return patch;
  return { ...patch, unitPriceSen: line.unitPriceSen, discountSen: line.discountSen, priceAuthored: true };
}

export const irQuoteApi = {
  get: (id: string) => authedFetch<IrQuoteAnswer>(`/mfg-sales-orders/ir-quote/${encodeURIComponent(id)}`),
  ordered: (id: string, docNo: string) =>
    authedFetch<{ ok: true }>(`/mfg-sales-orders/ir-quote/${encodeURIComponent(id)}/order`, { method: 'POST', body: JSON.stringify({ docNo }) }),
};
