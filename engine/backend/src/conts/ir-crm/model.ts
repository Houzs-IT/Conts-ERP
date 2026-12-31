// Conts only: what passes between the IR CRM (the sales team's quotation app) and this ERP. Pure, so it is tested alone.
//
//   SKUs out        code, name, category, unit, photo, SELLING price and the main supplier's NAME (user, 24 Dec
//                   2026, for the CRM's SKU list alone). A cost or what a supplier charges never crosses: skuToWire
//                   builds each row field by field, so a column added to the read cannot leak by itself.
//   quotations in   one quotation's customer, rooms and lines, checked here before it is kept.

export const HANDOFF_DAYS = 30;
const MAX_ROOMS = 60;
const MAX_LINES = 500;
/** RM 100 million: a figure past it is a mistake, not a price. */
const MAX_SEN = 10_000_000_000;

export interface SkuRow {
  id: string; code: string; name: string | null; description: string | null; category_group: string | null; sub_category: string | null;
  uom: string | null; status: string | null; sell_price_sen: number | string | null; updated_at: string | null;
  model?: { model_code: string | null; name: string | null } | Array<{ model_code: string | null; name: string | null }> | null;
  photos?: Array<{ r2_key: string; thumb_key: string | null; is_primary: boolean | null; sort_order: number | null }> | null;
}

export interface IrSku {
  code: string; name: string; description: string; group: string; groupSort: number; subCategory: string; subSort: number; model: string; modelName: string;
  uom: string; active: boolean; sellPriceSen: number | null; photoUrl: string | null; updatedAt: string | null;
  /** The main supplier's name, as Products shows it; empty when the SKU has none. Its price never goes. */
  mainSupplier: string;
}

/** The categories and sub-categories as Products shows them, name and place, by code; a sub-category's key is group/code. */
export interface Shown { label: string; sort: number }
export interface CategoryNames { groups: ReadonlyMap<string, Shown>; subs: ReadonlyMap<string, Shown> }

export function skuToWire(r: SkuRow, photoUrl: (productId: string, key: string) => string, names: CategoryNames, supplier = ""): IrSku {
  const model = Array.isArray(r.model) ? r.model[0] : r.model;
  const photo = [...(r.photos ?? [])].sort((a, b) => Number(b.is_primary === true) - Number(a.is_primary === true) || (a.sort_order ?? 0) - (b.sort_order ?? 0)).at(0);
  const group = names.groups.get(r.category_group ?? ""), of = names.subs.get(`${r.category_group}/${r.sub_category}`);
  const sell = r.sell_price_sen == null ? null : Number(r.sell_price_sen);
  return {
    code: r.code, name: r.name?.trim() || r.code, description: r.description?.trim() ?? "", 
    group: group?.label ?? r.category_group ?? "", groupSort: group?.sort ?? 9999, subCategory: of?.label ?? r.sub_category ?? "", subSort: of?.sort ?? 9999,
    model: model?.model_code ?? "", modelName: model?.name ?? "", uom: r.uom ?? "", active: r.status === "ACTIVE",
    // 0 is "no price yet" on the SKU master, not a free item.
    sellPriceSen: sell != null && Number.isFinite(sell) && sell > 0 ? sell : null,
    photoUrl: photo ? photoUrl(r.id, photo.thumb_key ?? photo.r2_key) : null, updatedAt: r.updated_at ?? null,
    mainSupplier: supplier,
  };
}

export interface HandoffLine { code: string; name: string; description: string; qty: number; uom: string; unitPriceSen: number; source: string }
export interface HandoffRoom { name: string; lines: HandoffLine[] }
export interface Handoff {
  quoteRef: string; salesperson: string; quoteDate: string;
  customer: { name: string; phone: string; email: string; building: string; unitNo: string; address: string; propertyType: string; builtUpSqft: string; project: string; layout: string };
  rooms: HandoffRoom[]; discountSen: number; totalSen: number; note: string;
}

const isRow = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).trim().slice(0, max) : "");
const sen = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= MAX_SEN ? v : null);

/** What the quotation's lines come to, each rounded as the form rounds it. */
export const linesTotalSen = (rooms: readonly HandoffRoom[]) =>
  rooms.reduce((sum, r) => sum + r.lines.reduce((s, l) => s + Math.round(l.qty * l.unitPriceSen), 0), 0);

export function parseHandoff(body: unknown): { ok: true; handoff: Handoff } | { ok: false; error: string } {
  const no = (error: string) => ({ ok: false as const, error });
  if (!isRow(body)) return no("The quotation could not be read.");
  const quoteRef = text(body.quoteRef, 120);
  if (!quoteRef) return no("The quotation has no reference.");
  const c = isRow(body.customer) ? body.customer : {};
  const customer = {
    name: text(c.name, 200), phone: text(c.phone, 40), email: text(c.email, 200), building: text(c.building, 200), unitNo: text(c.unitNo, 80),
    address: text(c.address, 500), propertyType: text(c.propertyType, 80), builtUpSqft: text(c.builtUpSqft, 20),
    project: text(c.project, 200), layout: text(c.layout, 80),
  };
  if (!customer.name) return no("The quotation has no customer name.");
  if (!Array.isArray(body.rooms) || body.rooms.length > MAX_ROOMS) return no("The quotation's rooms could not be read.");
  const rooms: HandoffRoom[] = [];
  let count = 0;
  for (const r of body.rooms) {
    if (!isRow(r) || !Array.isArray(r.lines)) return no("A room of the quotation could not be read.");
    const lines: HandoffLine[] = [];
    for (const l of r.lines) {
      if (!isRow(l)) return no("An item of the quotation could not be read.");
      const name = text(l.name, 300);
      const unitPriceSen = sen(l.unitPriceSen);
      if (!name) return no("An item of the quotation has no name.");
      if (typeof l.qty !== "number" || !Number.isFinite(l.qty) || l.qty <= 0 || l.qty > 100_000) return no(`The quantity of ${name} could not be read.`);
      if (unitPriceSen === null) return no(`The price of ${name} could not be read.`);
      lines.push({ code: text(l.code, 120), name, description: text(l.description, 1000), qty: l.qty, uom: text(l.uom, 30) || "UNIT", unitPriceSen, source: text(l.source, 20) });
    }
    count += lines.length;
    if (lines.length) rooms.push({ name: text(r.name, 120) || "Common area", lines });
  }
  if (!count) return no("The quotation has no items.");
  if (count > MAX_LINES) return no(`The quotation has more than ${MAX_LINES} items.`);
  const discountSen = sen(body.discountSen ?? 0), totalSen = sen(body.totalSen);
  if (discountSen === null || totalSen === null) return no("The quotation's total could not be read.");
  // The money is the customer's: what arrives must add up to what they were quoted, or it is refused here.
  if (linesTotalSen(rooms) - discountSen !== totalSen) return no("The quotation's items and discount do not add up to its total.");
  return { ok: true, handoff: { quoteRef, salesperson: text(body.salesperson, 200), quoteDate: text(body.quoteDate, 10), customer, rooms, discountSen, totalSen, note: text(body.note, 2000) } };
}

/** Kept codes this ERP does not sell (a b2b or Excel item, a code since removed) are blanked for the person to match. */
export function withKnownCodes(h: Handoff, known: ReadonlyMap<string, { code: string; uom: string | null; category: string | null }>) {
  return {
    ...h,
    rooms: h.rooms.map((r) => ({ ...r, lines: r.lines.map((l) => {
      const sku = l.code ? known.get(l.code.toUpperCase()) : undefined;
      return { ...l, quotedCode: l.code, code: sku?.code ?? "", uom: sku?.uom || l.uom, itemGroup: sku?.category?.toLowerCase() ?? "others", matched: !!sku };
    }) })),
  };
}
export type MatchedHandoff = ReturnType<typeof withKnownCodes>;

export const isExpired = (updatedAt: string, now = Date.now()) => now - Date.parse(updatedAt) > HANDOFF_DAYS * 86_400_000;
