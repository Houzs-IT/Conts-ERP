import { lineDates, livePo, NO_AREA, type ManagedLine } from "./renovationBetaLines";
import type { DeliveryLine, SiteDelivery, SitePhoto } from "./renovationBetaSiteApi";

export type DocView = "doc" | "category" | "area";

const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export interface DocRef { id: string; no: string }

export interface DocSummary {
  pos: string[];
  clientPo: boolean;
  deliverOn: string[];
  dos: DocRef[];
  grs: DocRef[];
  lineCount: number;
  units: number;
}

const linesOf = (d: SiteDelivery): DeliveryLine[] => d.lines ?? [];

function poOf(l: ManagedLine, poLineId: string | null): string | null {
  const hit = poLineId ? l.pos.find((p) => p.poLineId === poLineId) : undefined;
  return (hit ?? livePo(l))?.poNumber ?? null;
}

export function docSummary(d: SiteDelivery, lines: readonly ManagedLine[], all: readonly SiteDelivery[]): DocSummary {
  const byId = new Map(lines.map((l) => [l.id, l] as const));
  const pos: string[] = [];
  const dates = new Set<string>();
  let clientPo = false;
  for (const x of linesOf(d)) {
    const l = x.soItemId ? byId.get(x.soItemId) : undefined;
    if (!l) continue;
    const po = poOf(l, x.poLineId);
    if (po && !pos.includes(po)) pos.push(po);
    if (!po && l.goesTo === "client") clientPo = true;
    const on = lineDates(l).deliverOn;
    if (on) dates.add(on);
  }
  if (pos.length === 0 && d.poNumber) pos.push(d.poNumber);
  const mine = new Set(linesOf(d).map((x) => x.soItemId).filter((x): x is string => !!x));
  const other = (type: SiteDelivery["type"]): DocRef[] => all
    .filter((o) => o.type === type && o.id !== d.id && linesOf(o).some((x) => x.soItemId != null && mine.has(x.soItemId))).map((o) => ({ id: o.id, no: o.no }));
  return {
    pos, clientPo, deliverOn: [...dates].sort(),
    dos: d.type === "goods_received" ? other("delivery_order") : [],
    grs: d.type === "delivery_order" ? other("goods_received") : [],
    lineCount: linesOf(d).length, units: linesOf(d).reduce((n, x) => n + x.qty, 0),
  };
}

export function datesText(days: readonly string[], fmt: (iso: string) => string): string | null {
  if (days.length === 0) return null;
  if (days.length <= 2) return days.map(fmt).join(", ");
  return `${fmt(days[0])} to ${fmt(days[days.length - 1])}`;
}

export interface DeliveredLine {
  key: string;
  line: ManagedLine;
  docs: Array<{ d: SiteDelivery; qty: number }>;
  qty: number;
  poNumber: string | null;
  clientPo: boolean;
  deliverOn: string | null;
  photos: SitePhoto[];
  dos: DocRef[];
}

export interface DeliveredGroup { key: string; label: string; lines: DeliveredLine[] }

export function deliveredGroups(
  deliveries: readonly SiteDelivery[], lines: readonly ManagedLine[], view: "category" | "area", all: readonly SiteDelivery[] = deliveries,
): DeliveredGroup[] {
  const order = new Map(lines.map((l, i) => [l.id, i] as const));
  const byId = new Map(lines.map((l) => [l.id, l] as const));
  const rows = new Map<string, DeliveredLine>();
  for (const d of deliveries) {
    for (const x of linesOf(d)) {
      const l = x.soItemId ? byId.get(x.soItemId) : undefined;
      if (!l) continue;
      let r = rows.get(l.id);
      if (!r) {
        const po = poOf(l, x.poLineId);
        r = { key: l.id, line: l, docs: [], qty: 0, poNumber: po, clientPo: !po && l.goesTo === "client", deliverOn: lineDates(l).deliverOn, photos: [],
          dos: all.filter((o) => o.type === "delivery_order" && linesOf(o).some((y) => y.soItemId === l.id)).map((o) => ({ id: o.id, no: o.no })) };
        rows.set(l.id, r);
      }
      const had = r.docs.find((y) => y.d.id === d.id);
      if (had) had.qty += x.qty; else r.docs.push({ d, qty: x.qty });
      r.qty += x.qty;
    }
  }
  const groups = new Map<string, { label: string; sort: number; lines: DeliveredLine[] }>();
  for (const r of rows.values()) {
    const area = r.line.area?.trim() || NO_AREA;
    const label = view === "category" ? r.line.categoryLabel : area;
    const sort = view === "category" ? r.line.categorySort : area === NO_AREA ? Number.MAX_SAFE_INTEGER : order.get(r.line.id) ?? 0;
    const g = groups.get(label) ?? { label, sort, lines: [] };
    g.sort = Math.min(g.sort, sort);
    r.photos = r.docs.flatMap((y) => y.d.photos.filter((p) => view !== "area" || p.area == null || same(p.area, area)));
    g.lines.push(r);
    groups.set(label, g);
  }
  return [...groups.values()]
    .sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label))
    .map((g) => ({
      key: `${view}:${g.label}`,
      label: g.label,
      lines: g.lines.sort((a, b) => (view === "category" ? a.line.subSort - b.line.subSort : 0) || (order.get(a.key) ?? 0) - (order.get(b.key) ?? 0)),
    }));
}

export interface LineDoc { id: string; no: string; at: string | null; qty: number }

export function lineDocs(soItemId: string, deliveries: readonly SiteDelivery[], type: SiteDelivery["type"]): LineDoc[] {
  const out: LineDoc[] = [];
  for (const d of deliveries) {
    if (d.type !== type) continue;
    const mine = linesOf(d).filter((x) => x.soItemId === soItemId);
    if (mine.length > 0) out.push({ id: d.id, no: d.no, at: d.at, qty: mine.reduce((n, x) => n + x.qty, 0) });
  }
  return out;
}
