/* The Beta PO tab as the project's line manager (owner, 24 Oct 2026). Shapes mirror
   engine/backend/src/services/renovation/betaLines.ts.

   An edit here (SKU, colour, qty, remark) is a VO: "Save & post to VO" raises it through the sales order's own
   amendment route and applies it on the spot through the same apply route the SO screen's Record VO uses
   (vendor/scm/lib/so-amendment-queries.ts createAmendmentThenApplyOwn). No approval step: a confirmed Conts order's VO
   applies when raised (backend scm/lib/renovation-vo-rule.ts). The VO is the record. */

import { api } from "../../api/client";
import { authedFetch } from "../../vendor/scm/lib/authed-fetch";
import type { CreateAmendmentLine } from "../../vendor/scm/lib/so-amendment-queries";

export type Mark = "yes" | "part" | "no";
export type GoesTo = "po" | "client" | "works";

export interface LinePo {
  poId: string; poNumber: string; poStatus: string; poLineId: string;
  poDate: string | null;
  deliveryDate: string | null;
  supplierRevised: boolean;
  qty: number; received: number;
  photoKeys: string[];
  supplierName?: string | null;
}

export interface SupplierChoice { id: string; code: string; name: string; main: boolean; priceSen: number | null }

export interface PendingPoChange { id: string; amendmentNo: string; poId: string; poNumber: string; voLabel: string | null }

export interface LinePlan { orderOn: string | null; deliverOn: string | null; noPo: boolean }

export interface LineMaterial { code: string; name: string | null; uom: string | null; qty: number }
export interface RawMaterialSku { code: string; name: string | null; uom: string | null }

export interface ManagedLine {
  id: string;
  soDocNo: string;
  soStatus: string;
  voLocked: boolean;
  lineNo: number | null;
  itemCode: string;
  description: string;
  variantText: string | null;
  variants: Record<string, unknown>;
  itemGroup: string | null;
  uom: string;
  qty: number;
  unitPriceSen: number | null;
  discountSen: number | null;
  amountSen: number | null;
  area: string | null;
  remark: string | null;
  supplierName: string | null;
  supplierId?: string | null;
  contractLineId?: string | null;
  supplierChoices?: SupplierChoice[];
  warehouseId?: string | null;
  warehouseName?: string | null;
  materials?: LineMaterial[];
  materialsClosedBy?: string | null;
  goesTo: GoesTo;
  categoryCode: string | null;
  subCode: string | null;
  variantCategory: string | null;
  categoryLabel: string;
  categorySort: number;
  subLabel: string;
  subSort: number;
  pos: LinePo[];
  photoKeys: string[];
  skuPhotos: Array<{ productId: string; key: string; thumbKey: string | null }>;
  gr: Mark;
  do: Mark;
  plan: LinePlan;
}

export interface LinesAnswer {
  finance: boolean;
  plansReady: boolean;
  sos: Array<{ docNo: string; status: string; voLocked: boolean; renovation: boolean }>;
  lines: ManagedLine[];
  suppliers?: Array<{ id: string; name: string }>;
  warehouses?: Array<{ id: string; code: string; name: string }>;
  pendingPoChanges: PendingPoChange[];
  /** The caller's role sees only some product categories: lines of the others are left out by the server. */
  categoryRestricted: boolean;
}

const B = "/api/beta";

export const linesApi = {
  rawMaterials: (): Promise<{ skus: RawMaterialSku[] }> => api.get<{ skus: RawMaterialSku[] }>(`${B}/raw-materials`),
  saveMaterials: (projectId: number, itemId: string, materials: Array<{ code: string; qty: number }>): Promise<{ ok: true }> =>
    api.put<{ ok: true }>(`${B}/projects/${projectId}/lines/${encodeURIComponent(itemId)}/materials`, { materials }),
  lines: (projectId: number): Promise<LinesAnswer> => api.get<LinesAnswer>(`${B}/projects/${projectId}/lines`),
  savePlan: (projectId: number, itemId: string, b: Partial<LinePlan>): Promise<{ ok: true; plan: LinePlan }> =>
    api.put<{ ok: true; plan: LinePlan }>(`${B}/projects/${projectId}/lines/${encodeURIComponent(itemId)}/plan`, b),
  savePlans: (projectId: number, itemIds: readonly string[], b: Partial<LinePlan>): Promise<{ ok: true; saved: string[]; refused: { itemCode: string; reason: string }[] }> =>
    api.put<{ ok: true; saved: string[]; refused: { itemCode: string; reason: string }[] }>(`${B}/projects/${projectId}/line-plans`, { itemIds, ...b }),
  saveSupplier: (projectId: number, itemId: string, supplierId: string): Promise<{ ok: true; supplierId: string; supplierName: string }> =>
    api.put<{ ok: true; supplierId: string; supplierName: string }>(`${B}/projects/${projectId}/lines/${encodeURIComponent(itemId)}/supplier`, { supplierId }),
  saveWarehouse: (projectId: number, itemId: string, warehouseId: string): Promise<{ ok: true; warehouseId: string; warehouseName: string }> =>
    api.put<{ ok: true; warehouseId: string; warehouseName: string }>(`${B}/projects/${projectId}/lines/${encodeURIComponent(itemId)}/warehouse`, { warehouseId }),
  setPoLineDelivery: (poId: string, poLineId: string, deliveryDate: string | null): Promise<unknown> =>
    authedFetch(`/mfg-purchase-orders/${encodeURIComponent(poId)}/items/${encodeURIComponent(poLineId)}`, { method: "PATCH", body: JSON.stringify({ deliveryDate }) }),
  confirmPoChange: (amendmentId: string): Promise<unknown> =>
    authedFetch(`/po-amendments/${encodeURIComponent(amendmentId)}/approve`, { method: "PATCH" }),
};

export interface LineEdit {
  itemCode?: string;
  pickedName?: string;
  pickedPriceSen?: number;
  colour?: string;
  variants?: Record<string, unknown>;
  qty?: number;
  remark?: string;
}

const VARIANT_WORDS: ReadonlyArray<readonly [string, string]> = [
  ["fabricCode", "Fabric"], ["seatHeight", "Seat size"], ["divanHeight", "Divan height"], ["legHeight", "Leg height"],
  ["gap", "Gap"], ["totalHeight", "Total height"],
];

const asText = (v: unknown): string => (v === undefined || v === null ? "" : String(v).trim());

export function variantsAfter(l: Pick<ManagedLine, "variants">, picked: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = { ...l.variants, ...(picked ?? {}) };
  delete out.remark;
  return out;
}

export function colourOf(l: Pick<ManagedLine, "variants">): string {
  const v = l.variants.colorCode;
  return typeof v === "string" ? v : "";
}

export function effectiveEdit(l: ManagedLine, e: LineEdit | undefined): LineEdit | null {
  if (!e) return null;
  const out: LineEdit = {};
  if (e.itemCode !== undefined && e.itemCode.trim() && e.itemCode.trim() !== l.itemCode) {
    out.itemCode = e.itemCode.trim();
    if (e.pickedName !== undefined) out.pickedName = e.pickedName;
    if (e.pickedPriceSen !== undefined) out.pickedPriceSen = e.pickedPriceSen;
  }
  if (e.colour !== undefined && e.colour.trim() !== colourOf(l).trim()) out.colour = e.colour.trim();
  if (e.variants) {
    const moved = Object.fromEntries(Object.entries(e.variants).filter(([k, v]) => asText(v) !== asText(l.variants[k])));
    if (Object.keys(moved).length) out.variants = moved;
  }
  if (e.qty !== undefined && Number.isFinite(e.qty) && e.qty !== l.qty) out.qty = e.qty;
  if (e.remark !== undefined && e.remark.trim() !== (l.remark ?? "").trim()) out.remark = e.remark.trim();
  return Object.keys(out).length ? out : null;
}

// Same rule as the SO line card: a SKU swap keeps the line's price, so the picked SKU's sell price is not used.
export function unitAfter(l: ManagedLine): number | null {
  return l.unitPriceSen;
}

export function amountAfter(l: ManagedLine, e: LineEdit | null): number | null {
  const unit = unitAfter(l);
  if (unit === null || l.amountSen === null) return null;
  if (!e || (e.qty === undefined && e.itemCode === undefined)) return l.amountSen;
  const qty = e.qty ?? l.qty;
  return Math.max(0, qty * unit - (l.discountSen ?? 0));
}

export function editProblem(e: LineEdit | null): string | null {
  if (!e) return null;
  if (e.qty !== undefined && (!Number.isInteger(e.qty) || e.qty < 1)) return "Qty must be a whole number, 1 or more.";
  return null;
}

export function editWords(l: ManagedLine, e: LineEdit): string[] {
  const out: string[] = [];
  if (e.itemCode) out.push(`SKU ${l.itemCode} -> ${e.itemCode}${e.pickedName ? ` (${e.pickedName})` : ""}`);
  if (e.colour !== undefined) out.push(`Colour ${colourOf(l) || "none"} -> ${e.colour || "none"}`);
  for (const [k, label] of VARIANT_WORDS) {
    if (e.variants && k in e.variants) out.push(`${label} ${asText(l.variants[k]) || "none"} -> ${asText(e.variants[k]) || "none"}`);
  }
  if (e.qty !== undefined) out.push(`Qty ${l.qty} -> ${e.qty}`);
  if (e.remark !== undefined) out.push(e.remark ? `Remark: ${e.remark}` : "Remark cleared");
  return out;
}

export function amendmentLine(l: ManagedLine, e: LineEdit): CreateAmendmentLine {
  const variants = variantsAfter(l, e.variants);
  if (e.colour !== undefined) {
    if (e.colour) variants.colorCode = e.colour;
    else delete variants.colorCode;
  }
  const qtyOnly = e.qty !== undefined && e.itemCode === undefined && e.colour === undefined && e.variants === undefined && e.remark === undefined;
  const unit = unitAfter(l);
  return {
    salesOrderItemId: l.id,
    changeType: qtyOnly ? "QTY" : "SPEC",
    newItemCode: e.itemCode ?? l.itemCode,
    newVariants: variants,
    newQty: e.qty ?? l.qty,
    ...(unit !== null ? { newUnitPriceSen: unit } : {}),
    ...(e.remark !== undefined || e.itemCode !== undefined ? { newRemark: e.remark ?? l.remark ?? "" } : {}),
    oldSnapshot: { itemCode: l.itemCode, variants: l.variants, qty: l.qty, unitPriceSen: l.unitPriceSen, description2: l.variantText },
  };
}

export interface VoBatch {
  docNo: string; reason: string; lines: CreateAmendmentLine[]; words: string[];
  optionIds: string[]; poOptionIds: string[];
}

export function voBatches(lines: readonly ManagedLine[], edits: Readonly<Record<string, LineEdit>>): VoBatch[] {
  const by = new Map<string, VoBatch>();
  for (const l of lines) {
    const e = effectiveEdit(l, edits[l.id]);
    if (!e || !l.voLocked) continue;
    const b = by.get(l.soDocNo) ?? { docNo: l.soDocNo, reason: "", lines: [], words: [], optionIds: [], poOptionIds: [] };
    b.lines.push(amendmentLine(l, e));
    if (e.variants) {
      b.optionIds.push(l.id);
      if (livePo(l)) b.poOptionIds.push(l.id);
    }
    b.words.push(`${l.itemCode}: ${editWords(l, e).join("; ")}`);
    by.set(l.soDocNo, b);
  }
  return [...by.values()].map((b) => ({
    ...b,
    reason: `Changed on the project PO tab: ${b.words.join(" | ")}`.slice(0, 1000),
  }));
}

export function refusalText(e: unknown): string {
  const err = e as { body?: string; message?: string } | null;
  if (err?.body) {
    try {
      const b = JSON.parse(err.body) as { message?: string; reason?: string };
      if (b.reason || b.message) return String(b.reason ?? b.message);
    } catch { /* not JSON */ }
  }
  return err?.message || "The change could not be saved.";
}

export interface PostedVo {
  docNo: string;
  amendmentNo: string | null;
  applied: boolean;
  poFlags?: number;
  refusal: string | null;
  followUps: Array<{ poNumber: string; amendmentNo: string }>;
}

interface CreatedVo { amendment?: { id: string; amendment_no: string }; amendments?: Array<{ id: string; amendment_no: string }>; selfApprovable?: string[] }
interface AppliedVo { poFollowUps?: Array<{ poNumber: string; amendmentNo: string }> }

export interface ContractLineEdit { soItemId: string; qty?: number; itemCode?: string; unitPriceSen?: number; variants?: Record<string, unknown>; remark?: string }

export function contractLineEdits(b: VoBatch): ContractLineEdit[] {
  return b.lines.flatMap((l) => {
    const old = (l.oldSnapshot ?? {}) as { itemCode?: string; qty?: number };
    const e: ContractLineEdit = { soItemId: l.salesOrderItemId ?? "" };
    if (l.newItemCode && l.newItemCode !== old.itemCode) Object.assign(e, { itemCode: l.newItemCode, remark: l.newRemark ?? "" });
    if (l.newQty !== undefined && l.newQty !== old.qty) e.qty = l.newQty;
    return e.itemCode !== undefined || e.qty !== undefined ? [e] : [];
  });
}

export async function postContractLineEdits(docNo: string, edits: ContractLineEdit[], title: string): Promise<{ voNo: string; flags: number }> {
  return authedFetch<{ voNo: string; flags: number }>(`/renovation/sales-orders/${encodeURIComponent(docNo)}/line-edits`, {
    method: "POST", body: JSON.stringify({ edits, title: title.slice(0, 200) }),
  });
}

/** A renovation contract refuses the SO amendment route (its lines change by a contract VO, which only adds or omits).
    Options and remarks are written to the line itself (renovation-so-info spec route) with no VO; on a line a live PO
    buys, the server flags its PO line for purchasing (owner, 4 Nov 2026). Qty and SKU changes then raise the contract VO; a line whose options
    and qty or SKU both moved sends its options with that edit, so it is replaced once, as it now is. */
export async function postContractLines(b: VoBatch): Promise<PostedVo> {
  const vos: string[] = [];
  let flags = 0;
  try {
    const edits = contractLineEdits(b);
    for (const l of b.lines) {
      const id = l.salesOrderItemId ?? "";
      const edit = edits.find((e) => e.soItemId === id);
      if (edit && b.optionIds.includes(id)) {
        edit.variants = (l.newVariants ?? {}) as Record<string, unknown>;
        if (l.newRemark !== undefined) edit.remark = l.newRemark;
        continue;
      }
      if (l.changeType === "QTY") continue;
      const r = await authedFetch<{ flags?: number } | null>(`/renovation-so-info/${encodeURIComponent(b.docNo)}/lines/${encodeURIComponent(id)}/spec`, {
        method: "PUT", body: JSON.stringify({ variants: l.newVariants ?? {}, ...(l.newRemark !== undefined ? { remark: l.newRemark } : {}) }),
      });
      flags += r?.flags ?? 0;
    }
    if (edits.length) {
      const r = await postContractLineEdits(b.docNo, edits, "Changed on the project PO tab");
      vos.push(r.voNo);
      flags += r.flags ?? 0;
    }
  } catch (e) {
    return { docNo: b.docNo, amendmentNo: vos.join(", ") || null, applied: false, refusal: refusalText(e), followUps: [], poFlags: flags };
  }
  return { docNo: b.docNo, amendmentNo: vos.join(", ") || null, applied: true, refusal: null, followUps: [], poFlags: flags };
}

export async function postVo(b: VoBatch, idempotencyKey: string): Promise<PostedVo> {
  let created: CreatedVo;
  try {
    created = await authedFetch<CreatedVo>(`/mfg-sales-orders/${encodeURIComponent(b.docNo)}/amendments`, {
      method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ reason: b.reason, lines: b.lines }),
    });
  } catch (e) {
    return { docNo: b.docNo, amendmentNo: null, applied: false, refusal: refusalText(e), followUps: [] };
  }
  const all = created.amendments ?? (created.amendment ? [created.amendment] : []);
  const out: PostedVo = { docNo: b.docNo, amendmentNo: all.map((a) => a.amendment_no).join(", ") || null, applied: true, refusal: null, followUps: [] };
  const ids = created.selfApprovable ?? [];
  if (ids.length < all.length) {
    out.applied = false;
    out.refusal = "This VO was recorded but could not be applied for you: your account cannot apply sales order changes.";
  }
  for (const id of ids) {
    try {
      const r = await authedFetch<AppliedVo>(`/so-amendments/${encodeURIComponent(id)}/approve-so`, { method: "PATCH" });
      out.followUps.push(...(r.poFollowUps ?? []));
    } catch (e) {
      out.applied = false;
      out.refusal = refusalText(e);
      try {
        await authedFetch(`/so-amendments/${encodeURIComponent(id)}/withdraw`, { method: "PATCH", body: JSON.stringify({ reason: `Not applied: ${out.refusal}`.slice(0, 500) }) });
      } catch { /* it stays open; the VO tab shows it */ }
    }
  }
  return out;
}

export interface CategoryBlock { key: string; label: string; count: number; subs: Array<{ key: string; label: string; items: ManagedLine[] }> }

export function byCategory(items: readonly ManagedLine[]): CategoryBlock[] {
  const cats = new Map<string, { sort: number; subs: Map<string, { sort: number; items: ManagedLine[] }> }>();
  for (const i of items) {
    const c = cats.get(i.categoryLabel) ?? { sort: i.categorySort, subs: new Map() };
    const s = c.subs.get(i.subLabel) ?? { sort: i.subSort, items: [] };
    s.items.push(i);
    c.subs.set(i.subLabel, s);
    cats.set(i.categoryLabel, c);
  }
  return [...cats.entries()]
    .sort((a, b) => a[1].sort - b[1].sort || a[0].localeCompare(b[0]))
    .map(([label, c]) => {
      const subs = [...c.subs.entries()].sort((a, b) => a[1].sort - b[1].sort || a[0].localeCompare(b[0]))
        .map(([sl, s]) => ({ key: `${label}/${sl}`, label: sl, items: s.items }));
      return { key: label, label, subs, count: subs.reduce((n, s) => n + s.items.length, 0) };
    });
}

export function picksSupplier(l: ManagedLine): boolean {
  return !l.plan.noPo && !livePo(l);
}

export function supplierOf(l: ManagedLine): string | null {
  return livePo(l)?.supplierName ?? l.supplierName;
}

export function livePo(l: Pick<ManagedLine, "pos">): LinePo | null {
  return l.pos.find((p) => p.poStatus !== "CANCELLED") ?? null;
}

/** Goods received fix a line's SKU, options and price (owner, 4 Nov 2026); the server refuses too (renovation-spec-lock.ts). */
export function specLocked(l: Pick<ManagedLine, "pos">): boolean {
  return l.pos.some((p) => p.poStatus !== "CANCELLED" && p.received > 0);
}
export const SPEC_LOCKED_NOTE = "Goods received: the SKU, options and price are locked.";

export function lineDates(l: ManagedLine): { orderOn: string | null; deliverOn: string | null; fromPo: LinePo | null } {
  const po = livePo(l);
  return { orderOn: l.plan.orderOn, deliverOn: po ? po.deliveryDate : l.plan.deliverOn, fromPo: po };
}

export function dateSettable(l: ManagedLine, which: "orderOn" | "deliverOn", plansReady: boolean): boolean {
  if (!l.voLocked) return false;
  const po = livePo(l);
  if (which === "deliverOn" && po) return !po.supplierRevised;
  return plansReady;
}

export function dateFixedReason(l: ManagedLine, which: "orderOn" | "deliverOn", plansReady: boolean): string | null {
  if (dateSettable(l, which, plansReady)) return null;
  if (!l.voLocked) return "draft order: change it on the order";
  const po = livePo(l);
  if (which === "deliverOn" && po?.supplierRevised) return `supplier's revised date on ${po.poNumber}: change it on the PO`;
  return "planned dates are not switched on yet";
}

export function withDate(l: ManagedLine, which: "orderOn" | "deliverOn", value: string | null): ManagedLine {
  const po = livePo(l);
  if (which === "deliverOn" && po) {
    return { ...l, pos: l.pos.map((x) => (x.poLineId === po.poLineId ? { ...x, deliveryDate: value } : x)) };
  }
  return { ...l, plan: { ...l.plan, [which]: value } };
}

export function groupDate(lines: readonly ManagedLine[], which: "orderOn" | "deliverOn"): string | "mixed" | null {
  if (lines.length === 0) return null;
  const vals = new Set(lines.map((l) => lineDates(l)[which] ?? ""));
  if (vals.size > 1) return "mixed";
  return [...vals][0] || null;
}

export function groupRange(lines: readonly ManagedLine[], which: "orderOn" | "deliverOn"): { from: string | null; to: string | null; unset: number } {
  const days = lines.map((l) => lineDates(l)[which]).filter((x): x is string => !!x).sort();
  return { from: days[0] ?? null, to: days[days.length - 1] ?? null, unset: lines.length - days.length };
}

export function groupDateTargets(lines: readonly ManagedLine[], which: "orderOn" | "deliverOn", value: string | null, plansReady: boolean): ManagedLine[] {
  return lines.filter((l) => dateSettable(l, which, plansReady) && (lineDates(l)[which] ?? null) !== value);
}

export function lineLate(l: ManagedLine, today: string): "order" | "deliver" | null {
  const d = lineDates(l);
  if (!d.fromPo && !l.plan.noPo && l.goesTo === "po" && d.orderOn && d.orderOn < today) return "order";
  if (l.do !== "yes" && d.deliverOn && d.deliverOn < today) return "deliver";
  return null;
}

export const NO_AREA = "No area";

export function byAreaBlocks(items: readonly ManagedLine[]): CategoryBlock[] {
  const m = new Map<string, ManagedLine[]>();
  for (const i of items) {
    const k = i.area?.trim() || NO_AREA;
    m.set(k, [...(m.get(k) ?? []), i]);
  }
  return [...m.entries()]
    .sort((a, b) => Number(a[0] === NO_AREA) - Number(b[0] === NO_AREA))
    .map(([label, list]) => ({ key: `area:${label}`, label, count: list.length, subs: [{ key: `area:${label}/`, label: "", items: list }] }));
}
