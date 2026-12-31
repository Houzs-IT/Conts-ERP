/* The quotation on the sales order's page (owner, 6 Nov 2026: "Quotation 整个 FE 从 SO clone 过去"). The SO's form works on
   rooms and flat lines; a quotation keeps sections and doc lines. These two functions carry one to the other, and a
   saved line keeps every field the SO's row does not show (lump sums, TEXT lines, amount overrides, highlights). */

import { descriptionWithRemark, type DocHeader, type DocLine, type DocSection } from '../../lib/renovation/api';
import { EMPTY_CUSTOMER_PROPERTY, type CustomerPropertyValue } from '../projects/renovation/customerPropertyModel';
import type { QuoteParty } from '../renovation/QuotationCustomerCard';
import { placeRows } from '../renovation/roomSections';
import type { SoPrintRooms } from '../../vendor/scm/lib/so-print-rooms';
import { roundDiv } from '../../vendor/shared/renovation-money';
import type { LinePaint } from './paint/paintLineTypes';
import type { SoDisplayLine } from './soDetailParts';

export type QuotationLine = SoDisplayLine;

export interface QuoteFormLine {
  rid: string;
  itemCode: string;
  description: string;
  uom: string;
  qty: number;
  unitPriceSen: number;
  discountSen: number;
  unitCostSen: number;
  remark: string;
  photoUrls?: string[];
  variants: Record<string, unknown>;
  paint?: LinePaint | null;
}

export interface QuoteSources {
  /** The saved line behind a row, by row id. */
  lines: Record<string, DocLine>;
  /** The discount the row opened with: unchanged money keeps the saved discount and override as they are. */
  openedDiscountSen: Record<string, number>;
  /** The saved section behind a room, by room name. */
  rooms: Record<string, DocSection>;
}

const DEFAULT_ROOM = 'Common area';

/** qty x unit price in whole sen, rounded the way the PDF rounds a measured line (CONTS-0060: qty can be 5.5 FT). */
export const grossSen = (qty: number, unitPriceSen: number): number => roundDiv(Math.round(qty * 1000) * unitPriceSen, 1000);

/** The form's Qty for a saved line: a measured line shows its measure. */
export const formQty = (l: Pick<DocLine, 'qty' | 'measure'>): number => (l.measure ? Number(l.measure) : l.qty);

/** A decimal qty is stored as the line's measure (the qty column is whole numbers); a whole one stays the count. */
export function qtyFields(qty: number, uom: string, keepMeasure = false): Pick<DocLine, 'qty' | 'measure' | 'measureUom'> {
  if (Number.isInteger(qty) && !keepMeasure) return { qty, measure: null, measureUom: null };
  return { qty: 1, measure: String(qty), measureUom: uom.trim().toUpperCase() || 'FT' };
}

export const QUOTE_DISCOUNT_CODE = 'RENO-DISCOUNT';

const MAX_DISCOUNT_LABEL_LENGTH = 200;

/** A Discount line added on the quotation is the quotation's document discount, as on the contract SO (PR #1537): the
    server refuses RENO-DISCOUNT as a line, so the line leaves the sections and its amount, as a positive number,
    replaces the Document discount. A section left with nothing but that line goes with it. No such line: unchanged. */
export function discountLinesToHeader(sections: readonly DocSection[], header: Pick<DocHeader, 'docDiscountSen' | 'docDiscountLabel'>): {
  sections: DocSection[]; docDiscountSen: number; docDiscountLabel: string;
} {
  const isDiscount = (l: DocLine) => (l.itemCode ?? '').trim().toUpperCase() === QUOTE_DISCOUNT_CODE;
  const found = sections.flatMap((s) => s.lines.filter(isDiscount));
  if (found.length === 0) return { sections: [...sections], docDiscountSen: header.docDiscountSen, docDiscountLabel: header.docDiscountLabel };
  const docDiscountSen = found.reduce((sum, l) => sum + Math.abs(l.amountOverrideSen ?? grossSen(formQty(l), l.unitPriceSen)), 0);
  const typed = found.map((l) => l.description.trim()).find((d) => d !== '' && d.toLowerCase() !== 'discount') ?? '';
  const label = header.docDiscountLabel.trim() || typed;
  const remarks = [...new Set(found.map((l) => (l.remark ?? '').trim()))].filter((remark) => remark !== '' && !` - ${label} - `.includes(` - ${remark} - `));
  return {
    sections: sections
      .filter((s) => s.lumpSumSen != null || s.lines.length === 0 || s.lines.some((l) => !isDiscount(l)))
      .map((s) => ({ ...s, lines: s.lines.filter((l) => !isDiscount(l)) })),
    docDiscountSen,
    docDiscountLabel: remarks.length === 0 ? label : [label || 'Discount', ...remarks].join(' - ').slice(0, MAX_DISCOUNT_LABEL_LENGTH),
  };
}

/** A discount typed in RM is kept to the sen. The line stores it as a percent with two decimals, which cannot hold
    every amount (RM 175 off RM 1,050 is 16.666...%, and 16.67% gives back RM 175.03, CONTS-0150), so when the percent
    does not give the typed amount back, the line also keeps its amount. */
export function discountFields(grossSen: number, discountSen: number): Pick<DocLine, 'discountBp' | 'amountOverrideSen'> {
  const discountBp = grossSen > 0 ? Math.min(10000, Math.round((discountSen / grossSen) * 10000)) : 0;
  const fromPercent = Math.round((grossSen * (10000 - discountBp)) / 10000);
  const typed = grossSen - discountSen;
  return { discountBp, amountOverrideSen: discountSen > 0 && grossSen > 0 && fromPercent !== typed ? typed : null };
}

const openingDiscount = (l: DocLine): number => {
  const gross = grossSen(formQty(l), l.unitPriceSen);
  return l.amountOverrideSen != null ? gross - l.amountOverrideSen : Math.round((gross * l.discountBp) / 10000);
};

/** Rooms and rows for the form. A section with no heading shows as Common area and a repeated heading gets a number:
    the form names rooms uniquely, and saving puts the saved heading back. */
export function seedQuoteForm(sections: readonly DocSection[], newRid: () => string) {
  const rooms: string[] = [];
  const lineRoom: Record<string, string> = {};
  const lines: QuoteFormLine[] = [];
  const sources: QuoteSources = { lines: {}, openedDiscountSen: {}, rooms: {} };
  for (const s of sections) {
    const base = s.heading.trim() || DEFAULT_ROOM;
    let room = base;
    for (let n = 2; rooms.some((r) => r.toLowerCase() === room.toLowerCase()); n += 1) room = `${base} (${n})`;
    rooms.push(room);
    sources.rooms[room] = s;
    for (const l of s.lines) {
      const rid = newRid();
      const discountSen = openingDiscount(l);
      lines.push({
        rid, itemCode: l.itemCode ?? '', description: l.description, uom: (l.measure ? l.measureUom : null) ?? l.uom ?? 'UNIT', qty: formQty(l),
        unitPriceSen: l.unitPriceSen, discountSen, unitCostSen: l.unitCostSen, remark: l.remark ?? '', photoUrls: l.photoUrls, variants: l.variants ?? {},
        ...(l.paint ? { paint: l.paint } : {}),
      });
      lineRoom[rid] = room;
      sources.lines[rid] = l;
      sources.openedDiscountSen[rid] = discountSen;
    }
  }
  return { rooms, lineRoom, lines, sources };
}

/** The quotation's total discount as the Discount line it was typed as, so reopening shows it among the lines and
    removing that line removes the discount (staff, 24 Dec 2026: the discount moved to a field below the lines when
    saved, so deleting lines never cleared it). It saves back through discountLinesToHeader. */
export function discountIntoForm(
  seed: { rooms: string[]; lineRoom: Record<string, string>; lines: QuoteFormLine[] },
  header: Pick<DocHeader, 'docDiscountSen' | 'docDiscountLabel'>,
  newRid: () => string,
): { rooms: string[]; lineRoom: Record<string, string>; lines: QuoteFormLine[] } {
  if (!(header.docDiscountSen > 0)) return seed;
  const rooms = seed.rooms.length ? seed.rooms : [DEFAULT_ROOM];
  const rid = newRid();
  return {
    rooms,
    lineRoom: { ...seed.lineRoom, [rid]: rooms[rooms.length - 1] },
    lines: [...seed.lines, {
      rid, itemCode: QUOTE_DISCOUNT_CODE, description: header.docDiscountLabel.trim() || 'Discount', uom: 'LOT', qty: 1,
      unitPriceSen: -header.docDiscountSen, discountSen: 0, unitCostSen: 0, remark: '', variants: {},
    }],
  };
}

export function packageIntoForm(sections: readonly DocSection[], rooms: readonly string[], fallbackRoom: string, newRid: () => string) {
  const nextRooms = [...rooms];
  const lineRoom: Record<string, string> = {};
  const lines: QuoteFormLine[] = [];
  const sourceLines: Record<string, DocLine> = {};
  for (const section of sections) {
    const wanted = section.heading.trim() || fallbackRoom.trim() || DEFAULT_ROOM;
    const room = nextRooms.find((r) => r.toLowerCase() === wanted.toLowerCase()) ?? wanted;
    if (!nextRooms.includes(room)) nextRooms.push(room);
    for (const packageLine of section.lines) {
      if (!packageLine.itemCode) continue;
      const rid = newRid();
      lines.push({
        rid, itemCode: packageLine.itemCode, description: packageLine.description, uom: (packageLine.measure ? packageLine.measureUom : null) ?? packageLine.uom ?? 'UNIT', qty: formQty(packageLine),
        unitPriceSen: packageLine.unitPriceSen, discountSen: 0, unitCostSen: packageLine.unitCostSen,
        remark: packageLine.remark ?? '', variants: packageLine.variants ?? {},
      });
      lineRoom[rid] = room;
      sourceLines[rid] = { ...packageLine, voChange: null };
    }
  }
  return { rooms: nextRooms, lineRoom, lines, sourceLines };
}

export function withoutPackageRows<Row extends { rid: string }>(
  form: { rooms: readonly string[]; lineRoom: Readonly<Record<string, string>>; lines: readonly Row[] },
  packageId: string,
  packageOfRow: (rid: string) => string | null,
): { rooms: string[]; lineRoom: Record<string, string>; lines: Row[] } {
  const isFromPackage = (row: Row) => packageOfRow(row.rid) === packageId;
  const roomRows = (rows: readonly Row[]) => placeRows(form.rooms, rows.map((row) => ({ key: row.rid, room: form.lineRoom[row.rid] ?? '' })));
  const keptLines = form.lines.filter((row) => !isFromPackage(row));
  const before = roomRows(form.lines);
  const roomsLosingRows = new Set(form.lines.filter(isFromPackage).map((row) => before.roomOf[row.rid]));
  const after = roomRows(keptLines);
  const occupiedRooms = new Set(keptLines.map((row) => after.roomOf[row.rid]));
  const keptRids = new Set(keptLines.map((row) => row.rid));
  return {
    rooms: form.rooms.filter((room) => !roomsLosingRows.has(room) || occupiedRooms.has(room)),
    lineRoom: Object.fromEntries(Object.entries(form.lineRoom).filter(([rid]) => keptRids.has(rid))),
    lines: keptLines,
  };
}

const emptyDocLine = (room: string): DocLine => ({
  kind: 'ITEM', room, itemCode: null, description: '', qty: 1, measure: null, measureUom: null, uom: null, unitPriceSen: 0, listPriceSen: null,
  discountBp: 0, amountOverrideSen: null, isFoc: false, supplyByOwner: false, highlight: 'NONE', supplierId: null, unitCostSen: 0,
  stageCode: null, pageBreakBefore: false,
});

export function newPageFor(room: string, marks: Readonly<Record<string, boolean>>, sources: QuoteSources): boolean {
  if (Object.hasOwn(marks, room)) return marks[room] === true;
  return (sources.rooms[room] as DocSection | undefined)?.pageBreakBefore ?? false;
}

export function marksAfterRoomChange(
  marks: Readonly<Record<string, boolean>>,
  rooms: readonly string[],
  sources: QuoteSources,
  rename?: { from: string; to: string; on: boolean },
): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const r of new Set([...Object.keys(marks), ...Object.keys(sources.rooms)])) if (!rooms.includes(r)) out[r] = false;
  for (const [r, on] of Object.entries(marks)) if (rooms.includes(r)) out[r] = on;
  if (rename) out[rename.to] = rename.on;
  return out;
}

/** The form's rooms and rows as the quotation's sections. A row with no product and nothing saved behind it is left out. */
export function sectionsFromForm(
  rooms: readonly string[],
  lines: readonly QuoteFormLine[],
  lineRoom: Readonly<Record<string, string>>,
  sources: QuoteSources,
  pageBreaks: Readonly<Record<string, boolean>> = {},
): DocSection[] {
  const placed = placeRows(rooms, lines.map((l) => ({ key: l.rid, room: lineRoom[l.rid] ?? '' })));
  return placed.rooms.map((room) => {
    const saved = sources.rooms[room] as DocSection | undefined;
    const heading = saved ? saved.heading : room;
    return {
      heading, bandColor: saved?.bandColor ?? null, lumpSumSen: saved?.lumpSumSen ?? null,
      pageBreakBefore: newPageFor(room, pageBreaks, sources),
      lines: lines.filter((l) => placed.roomOf[l.rid] === room && (l.itemCode.trim() !== '' || sources.lines[l.rid])).map((l): DocLine => {
        const o = sources.lines[l.rid] as DocLine | undefined;
        if (o?.kind === 'TEXT') return { ...o, room: heading, description: l.description };
        const gross = grossSen(l.qty, l.unitPriceSen);
        const unchanged = o != null && formQty(o) === l.qty && o.unitPriceSen === l.unitPriceSen && sources.openedDiscountSen[l.rid] === l.discountSen;
        return {
          ...(o ?? emptyDocLine(heading)),
          room: heading, itemCode: l.itemCode.trim() || (o?.itemCode ?? null), uom: l.uom || null, ...(unchanged ? { qty: o.qty, measure: o.measure, measureUom: o.measureUom } : qtyFields(l.qty, l.uom, Boolean(o?.measure))),
          unitPriceSen: l.unitPriceSen, unitCostSen: l.unitCostSen,
          description: l.description, remark: l.remark.trim(), ...(l.photoUrls ? { photoUrls: l.photoUrls } : {}), variants: l.variants, ...(l.paint === undefined ? {} : { paint: l.paint }),
          ...(unchanged ? { discountBp: o.discountBp, amountOverrideSen: o.amountOverrideSen } : discountFields(gross, l.discountSen)),
        };
      }),
    };
  });
}

const numText = (n: number | null | undefined) => (n == null ? '' : String(n));

/** The SO's customer block from the quotation's header. The site address is one text there and two lines here. */
export function blockFromQuote(h: DocHeader, projectId: number | null): CustomerPropertyValue {
  const [address1 = '', ...rest] = (h.siteAddress ?? '').split('\n');
  return {
    ...EMPTY_CUSTOMER_PROPERTY, salespersonId: h.salespersonId ?? '', state: h.state ?? '', city: h.city ?? '', postcode: h.postcode ?? '', country: h.country ?? '',
    salesLocation: h.salesLocation ?? '', projectId, customerName: h.customerName, customerPhone: h.customerPhone ?? '', customerEmail: h.customerEmail ?? '',
    address1, address2: rest.join('\n'), building: h.building, unitNo: h.unitNo, propertyType: h.propertyType ?? '', layoutLabel: h.layoutLabel ?? '',
    bedrooms: h.bedroomsText || numText(h.bedrooms), bathrooms: numText(h.bathrooms), builtUpSqft: numText(h.builtUpSqft), landAreaSqft: numText(h.landAreaSqft), landSize: h.landSize ?? '',
  };
}

/** The other way, for the quotation's save. */
export function partyFromBlock(v: CustomerPropertyValue): QuoteParty {
  return {
    customerName: v.customerName, customerPhone: v.customerPhone, customerEmail: v.customerEmail, siteAddress: [v.address1, v.address2].filter(Boolean).join('\n'),
    building: v.building, unitNo: v.unitNo, propertyType: v.propertyType, layoutLabel: v.layoutLabel, bedrooms: v.bedrooms, bathrooms: v.bathrooms,
    builtUpSqft: v.builtUpSqft, landAreaSqft: v.landAreaSqft, landSize: v.landSize,
  };
}

/** The sections as sales order lines and rooms. A lump sum is a line of its own, as it becomes on the sales order. */
export function quotationLines(sections: readonly DocSection[]): { rows: QuotationLine[]; rooms: SoPrintRooms } {
  const rows: QuotationLine[] = [];
  const order: string[] = [];
  const byItem: Record<string, string> = {};
  const breakBefore: string[] = [];
  sections.forEach((s, si) => {
    const room = s.heading.trim() || DEFAULT_ROOM;
    if (!order.some((r) => r.toLowerCase() === room.toLowerCase())) order.push(room);
    if (s.pageBreakBefore) breakBefore.push(room);
    if (s.lumpSumSen != null) {
      const id = `lump-${si}`;
      rows.push({ id, item_code: 'RENO-ADJUST', description: room, description2: null, uom: 'LOT', qty: 1, unit_price_sen: s.lumpSumSen, discount_sen: 0, total_sen: s.lumpSumSen });
      byItem[id] = room;
    }
    s.lines.forEach((l, li) => {
      const id = l.id ?? `line-${si}-${li}`;
      const gross = grossSen(formQty(l), l.unitPriceSen);
      const total = s.lumpSumSen != null ? 0 : l.netSen ?? gross;
      rows.push({
        id, item_code: l.itemCode ?? '', description: descriptionWithRemark(l), description2: null, uom: (l.measure ? l.measureUom : null) ?? l.uom ?? '', qty: formQty(l), unit_price_sen: l.unitPriceSen,
        discount_sen: s.lumpSumSen != null ? 0 : Math.max(0, gross - total), total_sen: total,
        item_group: 'RENOVATION', variants: l.variants ?? null, photo_urls: l.photoUrls ?? [],
      });
      byItem[id] = room;
    });
  });
  return { rows, rooms: { order, byItem, breakBefore } };
}

/** The sales order fields the quotation's save carries beside the party. */
export const soFieldsFromBlock = (v: CustomerPropertyValue) => ({
  salespersonId: v.salespersonId, state: v.state, city: v.city, postcode: v.postcode, country: v.country, salesLocation: v.salesLocation,
});
