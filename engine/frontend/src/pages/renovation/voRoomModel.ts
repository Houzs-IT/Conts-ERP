import { lineAmounts, roundDiv } from '../../vendor/shared/renovation-money';
import { isMeasuredUom } from '../../vendor/scm/lib/so-line-measure';
import type { DocLine, DocSection, LineSpec, VoEdits, VoLineAdd, VoLineEdit } from '../../lib/renovation/api';

// `gone`: an edit to a contract line another VO already took out; it can only be undone.
export type RowKind = 'same' | 'changed' | 'removed' | 'added' | 'gone';

export interface RoomRow {
  key: string;
  kind: RowKind;
  line: DocLine | null;
  soItemId: string | null;
  addIndex: number | null;
  sku: string | null;
  oldSku: string | null;
  name: string;
  oldName: string | null;
  qty: number;
  oldQty: number | null;
  unitPriceSen: number;
  oldPriceSen: number | null;
  /* The qty shown is a size (20.5 FT), and the price is per unit of it. */
  measured: boolean;
  /* The SKU sells by length or area, so its qty may be a decimal (owner, 2 Dec 2026). */
  sizable: boolean;
  amountSen: number;
  deltaSen: number;
  spec: LineSpec | null;
  variants: Record<string, unknown>;
  optionsChanged: boolean;
  remark: string | null;
  oldRemark: string | null;
}

export interface Room { name: string; rows: RoomRow[]; deltaSen: number }

export interface RoomTotals { addSen: number; omitSen: number; netSen: number; changed: number; added: number; removed: number }

export const NEW_ROOM_FALLBACK = 'Additional works';
export const GONE_ROOM = 'No longer on the contract';

const netOf = (l: Pick<DocLine, 'kind' | 'qty' | 'measureMilli' | 'measureUom' | 'uom' | 'unitPriceSen' | 'discountBp' | 'amountOverrideSen' | 'isFoc'>): number =>
  lineAmounts({ kind: l.kind, qty: l.qty, measureMilli: l.measureMilli ?? null, measureUom: l.measureUom, uom: l.uom, unitPriceSen: l.unitPriceSen, discountBp: l.discountBp, amountOverrideSen: l.amountOverrideSen, isFoc: l.isFoc }).netSen;

export function editableLines(sections: DocSection[]): Array<{ room: string; line: DocLine; soItemId: string }> {
  const lines = sections.flatMap((section) => (section.lumpSumSen !== null ? [] : section.lines.flatMap((line) => (
    (line.kind === 'ITEM' || line.kind === 'CHILD') && line.soItemId && !line.omittedByVoId && !line.soItemCancelled
      ? [{ room: line.room.trim() || section.heading.trim() || NEW_ROOM_FALLBACK, line, soItemId: line.soItemId }]
      : []))));
  /* In the sales order's own line order, as Edit SO shows it: each approved VO adds a section of its own, so section
     order alone would keep a VO's lines below the rest whatever order they were dragged to (owner, 1 Dec 2026). */
  return lines.map((x, i) => ({ x, i }))
    .sort((a, b) => (a.x.line.soLineNo ?? Number.MAX_SAFE_INTEGER) - (b.x.line.soLineNo ?? Number.MAX_SAFE_INTEGER) || a.i - b.i)
    .map(({ x }) => x);
}

// Lines reach the editor only through editableLines, so each has its SO line.
const soItemOf = (line: DocLine): string => line.soItemId ?? '';

export function sameOptions(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  // Only filled-in values count, so a cleared pick and a missing key read the same.
  const filled = (o: Record<string, unknown>): string => JSON.stringify(Object.entries(o)
    .filter(([key, value]) => key !== 'remark' && value !== null && value !== undefined && value !== '')
    .sort(([x], [y]) => x.localeCompare(y)));
  return filled(a) === filled(b);
}

function rowOf(line: DocLine, soItemId: string, edit: VoLineEdit | undefined, spec: LineSpec | null): RoomRow {
  const oldNet = netOf(line);
  const e = edit;
  const variants = e?.variants ?? spec?.variants ?? {};
  const remark = e?.remark !== undefined ? e.remark : spec?.remark ?? null;
  const optionsChanged = e?.variants !== undefined && !sameOptions(e.variants, spec?.variants ?? {});
  const remarkChanged = e?.remark !== undefined && e.remark.trim() !== (spec?.remark ?? '').trim();
  const lineSize = line.measureMilli != null ? line.measureMilli / 1000 : null;
  const measuredNow = e?.measure !== undefined ? e.measure !== null : lineSize !== null;
  const base = {
    key: soItemId, line, soItemId, addIndex: null, oldSku: null, oldName: null, oldQty: null, oldPriceSen: null,
    measured: measuredNow, sizable: lineSize !== null || isMeasuredUom(line.measureUom ?? line.uom),
    spec, variants, optionsChanged, remark, oldRemark: remarkChanged ? spec?.remark ?? null : null,
  };
  const shownWas = lineSize ?? line.qty;
  if (e?.remove) {
    return { ...base, kind: 'removed', sku: line.itemCode, name: line.description, qty: shownWas, unitPriceSen: line.unitPriceSen, amountSen: oldNet, deltaSen: -oldNet };
  }
  const newCode = e?.itemCode !== undefined && e.itemCode !== line.itemCode ? e.itemCode : null;
  const swapped = newCode !== null;
  const size = measuredNow ? (e?.measure ?? lineSize ?? 0) : null;
  const qty = size ?? e?.qty ?? line.qty;
  const price = e?.unitPriceSen ?? line.unitPriceSen;
  const moved = swapped || qty !== shownWas || (size !== null) !== (lineSize !== null) || price !== line.unitPriceSen;
  if (!moved && (optionsChanged || remarkChanged)) {
    return { ...base, kind: 'changed', sku: line.itemCode, name: line.description, qty, unitPriceSen: price, amountSen: oldNet, deltaSen: 0 };
  }
  if (!moved) {
    return { ...base, kind: 'same', sku: line.itemCode, name: line.description, qty, unitPriceSen: price, amountSen: oldNet, deltaSen: 0 };
  }
  const newNet = netOf({ ...line, qty: size !== null ? 1 : qty, measureMilli: size !== null ? Math.round(size * 1000) : null, unitPriceSen: price, amountOverrideSen: null });
  return {
    ...base, kind: 'changed',
    sku: newCode ?? line.itemCode, oldSku: swapped ? line.itemCode : null,
    name: newCode !== null ? e?.label || newCode : line.description, oldName: swapped ? line.description : null,
    qty, oldQty: qty !== shownWas ? shownWas : null, unitPriceSen: price, oldPriceSen: price !== line.unitPriceSen ? line.unitPriceSen : null,
    amountSen: newNet, deltaSen: newNet - oldNet,
  };
}

function addRow(a: VoLineAdd, i: number): RoomRow {
  const sized = a.measure != null;
  const amt = sized ? roundDiv(Math.round(Number(a.measure) * 1000) * a.unitPriceSen, 1000) : a.qty * a.unitPriceSen;
  return {
    key: `add-${i}`, kind: 'added', line: null, soItemId: null, addIndex: i, sku: a.itemCode, oldSku: null, name: a.label || a.itemCode, oldName: null,
    qty: sized ? Number(a.measure) : a.qty, oldQty: null, unitPriceSen: a.unitPriceSen, oldPriceSen: null, measured: sized, sizable: isMeasuredUom(a.uom),
    amountSen: amt, deltaSen: amt,
    spec: null, variants: {}, optionsChanged: false, remark: a.remark ?? null, oldRemark: null,
  };
}

export function roomsOf(sections: DocSection[], edits: VoEdits, specs: Record<string, LineSpec> = {}): Room[] {
  const byItem = new Map(edits.lines.map((e) => [e.soItemId, e]));
  const rooms = new Map<string, RoomRow[]>();
  const put = (room: string, r: RoomRow) => rooms.set(room, [...(rooms.get(room) ?? []), r]);
  const live = editableLines(sections);
  for (const { room, line, soItemId } of live) put(room, rowOf(line, soItemId, byItem.get(soItemId), specs[soItemId] ?? null));
  edits.adds.forEach((a, i) => put(a.room.trim() || NEW_ROOM_FALLBACK, addRow(a, i)));
  const liveIds = new Set(live.map((x) => x.soItemId));
  for (const e of edits.lines.filter((x) => !liveIds.has(x.soItemId))) {
    put(GONE_ROOM, {
      key: `gone-${e.soItemId}`, kind: 'gone', line: null, soItemId: e.soItemId, addIndex: null, sku: e.itemCode ?? null, oldSku: null,
      name: e.label || 'A line another VO has changed or removed', oldName: null, qty: e.qty ?? 0, oldQty: null, unitPriceSen: e.unitPriceSen ?? 0,
      oldPriceSen: null, measured: false, sizable: false, amountSen: 0, deltaSen: 0, spec: null, variants: {}, optionsChanged: false, remark: null, oldRemark: null,
    });
  }
  return [...rooms].map(([name, rows]) => ({ name, rows, deltaSen: rows.reduce((t, r) => t + r.deltaSen, 0) }));
}

export function totalsOf(rooms: Room[]): RoomTotals {
  const rows = rooms.flatMap((r) => r.rows);
  const addSen = rows.reduce((t, r) => t + Math.max(0, r.deltaSen), 0);
  const omitSen = rows.reduce((t, r) => t + Math.min(0, r.deltaSen), 0);
  return {
    addSen, omitSen, netSen: addSen + omitSen,
    changed: rows.filter((r) => r.kind === 'changed').length,
    added: rows.filter((r) => r.kind === 'added').length,
    removed: rows.filter((r) => r.kind === 'removed').length,
  };
}

function settle(edits: VoEdits, line: DocLine, e: VoLineEdit, spec?: LineSpec | null): VoEdits {
  const rest = edits.lines.filter((x) => x.soItemId !== e.soItemId);
  if (e.remove) return { ...edits, lines: [...rest, { soItemId: e.soItemId, remove: true }] };
  const out: VoLineEdit = { soItemId: e.soItemId };
  if (e.itemCode !== undefined && e.itemCode !== line.itemCode) { out.itemCode = e.itemCode; if (e.label) out.label = e.label; }
  if (e.qty !== undefined && e.qty !== line.qty) out.qty = e.qty;
  /* A size only when it differs from the line's own; a size replaces the qty (the line is then one piece). */
  if (e.measure !== undefined) {
    const lineSize = line.measureMilli != null ? line.measureMilli / 1000 : null;
    if (e.measure !== lineSize) out.measure = e.measure;
    if (typeof out.measure === 'number') delete out.qty;
  }
  if (e.unitPriceSen !== undefined && e.unitPriceSen !== line.unitPriceSen) out.unitPriceSen = e.unitPriceSen;
  // Without the line's spec, options and remark already on the edit are kept as they are.
  if (e.variants !== undefined && !(spec && sameOptions(e.variants, spec.variants))) out.variants = e.variants;
  // A swapped line is replaced on the server, so its remark goes along even when unchanged.
  if (e.remark !== undefined && (out.itemCode !== undefined || !(spec && e.remark.trim() === (spec.remark ?? '').trim()))) out.remark = e.remark;
  return { ...edits, lines: Object.keys(out).length > 1 ? [...rest, out] : rest };
}

export function setLineOptions(edits: VoEdits, line: DocLine, spec: LineSpec, patch: Record<string, unknown>): VoEdits {
  const e = editOf(edits, line);
  const next: Record<string, unknown> = { ...(e.variants ?? spec.variants), ...patch };
  // The remark is its own field, never one of the options.
  delete next.remark;
  return settle(edits, line, { ...e, variants: next }, spec);
}

export function setLineRemark(edits: VoEdits, line: DocLine, spec: LineSpec | null, remark: string): VoEdits {
  return settle(edits, line, { ...editOf(edits, line), remark: remark.slice(0, 500) }, spec);
}

export function setAddRemark(edits: VoEdits, i: number, remark: string): VoEdits {
  const text = remark.slice(0, 500);
  return { ...edits, adds: edits.adds.map((a, j) => (j === i ? { ...a, remark: text || undefined } : a)) };
}

const editOf = (edits: VoEdits, line: DocLine): VoLineEdit => {
  const e = edits.lines.find((x) => x.soItemId === line.soItemId);
  return e && !e.remove ? { ...e } : { soItemId: soItemOf(line) };
};

export function setLineQty(edits: VoEdits, line: DocLine, qty: number): VoEdits {
  if (!(qty > 0)) return removeLine(edits, line);
  const e = editOf(edits, line);
  const lineSize = line.measureMilli != null ? line.measureMilli / 1000 : null;
  /* A decimal on a SKU sold by length or area is a size (20.5 FT); a whole number is a count, which on a measured line
     turns it back into one unless it is the same size as before (owner, 2 Dec 2026). */
  if (!Number.isInteger(qty) && (lineSize !== null || isMeasuredUom(line.measureUom ?? line.uom))) {
    return settle(edits, line, { ...e, qty: undefined, measure: Math.round(qty * 1000) / 1000 });
  }
  if (lineSize !== null) {
    return settle(edits, line, qty === lineSize ? { ...e, qty: undefined, measure: undefined } : { ...e, qty: Math.trunc(qty), measure: null });
  }
  return settle(edits, line, { ...e, qty: Math.trunc(qty), measure: undefined });
}

export function setLinePrice(edits: VoEdits, line: DocLine, unitPriceSen: number): VoEdits {
  return settle(edits, line, { ...editOf(edits, line), unitPriceSen: Math.max(0, Math.round(unitPriceSen)) });
}

// Same rule as the SO line card: a swap keeps the line's price and remark. Without the spec the remark is unknown, so none is sent.
export function swapLine(edits: VoEdits, line: DocLine, p: { code: string; name: string }, spec: LineSpec | null = null): VoEdits {
  const e = editOf(edits, line);
  if (p.code === line.itemCode) return settle(edits, line, { ...e, itemCode: undefined, label: undefined }, spec);
  return settle(edits, line, { ...e, itemCode: p.code, label: p.name, ...(spec ? { remark: e.remark ?? spec.remark ?? '' } : {}) }, spec);
}

export function removeLine(edits: VoEdits, line: DocLine): VoEdits {
  return settle(edits, line, { soItemId: soItemOf(line), remove: true });
}

export function undoLine(edits: VoEdits, soItemId: string): VoEdits {
  return { ...edits, lines: edits.lines.filter((x) => x.soItemId !== soItemId) };
}

export function addLine(edits: VoEdits, room: string, p: { code: string; name: string; sellPriceSen: number; uom?: string | null }, fromPackageId: string | null = null): VoEdits {
  return { ...edits, adds: [...edits.adds, { room: room.trim() || NEW_ROOM_FALLBACK, itemCode: p.code, label: p.name, qty: 1, uom: p.uom ?? null, unitPriceSen: Math.max(0, p.sellPriceSen), fromPackageId }] };
}

export function setAddQty(edits: VoEdits, i: number, qty: number): VoEdits {
  // Stops at 1: taking an added line out is dropAdd, never a minus tap.
  return { ...edits, adds: edits.adds.map((a, j) => {
    if (j !== i) return a;
    /* A decimal on a SKU sold by length or area is a size: one piece of that size. */
    if (!Number.isInteger(qty) && qty > 0 && isMeasuredUom(a.uom)) return { ...a, qty: 1, measure: Math.round(qty * 1000) / 1000 };
    return { ...a, qty: Math.max(1, Math.trunc(qty)), measure: undefined };
  }) };
}

export function setAddPrice(edits: VoEdits, i: number, unitPriceSen: number): VoEdits {
  return { ...edits, adds: edits.adds.map((a, j) => (j === i ? { ...a, unitPriceSen: Math.max(0, Math.round(unitPriceSen)) } : a)) };
}

export function dropAdd(edits: VoEdits, i: number): VoEdits {
  return { ...edits, adds: edits.adds.filter((_, j) => j !== i) };
}

export function packageAdds(edits: VoEdits, sections: DocSection[], packageId: string | null, fallbackRoom: string, replace: boolean): { edits: VoEdits; skipped: number } {
  const kept = replace && packageId ? edits.adds.filter((a) => a.fromPackageId !== packageId) : edits.adds;
  let skipped = 0;
  const added: VoLineAdd[] = [];
  for (const s of sections) {
    for (const l of s.lines) {
      if (l.kind !== 'ITEM' && l.kind !== 'CHILD') continue;
      // The room editor adds a SKU at a unit price, so measured, free or discounted package lines are skipped.
      if (!l.itemCode || l.qty < 1 || l.measureMilli != null || l.isFoc || l.discountBp || l.amountOverrideSen != null) { skipped += 1; continue; }
      added.push({ room: s.heading.trim() || fallbackRoom.trim() || NEW_ROOM_FALLBACK, itemCode: l.itemCode, label: l.description, qty: l.qty, unitPriceSen: l.unitPriceSen, fromPackageId: packageId,
        ...(l.remark ? { remark: l.remark } : {}), ...(l.variants && Object.keys(l.variants).length > 0 ? { variants: l.variants } : {}) });
    }
  }
  return { edits: { ...edits, adds: [...kept, ...added] }, skipped };
}

export const EMPTY_EDITS: VoEdits = { lines: [], adds: [] };

export function isPreRoomDraft(draft: { edits?: VoEdits; omits: readonly unknown[]; adds: DocSection[] }): boolean {
  return !draft.edits && (draft.omits.length > 0
    || draft.adds.some((section) => section.lines.some((docLine) => Boolean(docLine.itemCode) || docLine.description.trim() !== '')));
}
