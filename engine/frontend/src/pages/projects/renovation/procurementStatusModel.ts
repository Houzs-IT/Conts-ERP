export interface GrRef { id: string; no: string; date: string | null; atSite: boolean; photos: number }
export interface DoRef { id: string; no: string; date: string | null; status: string; delivered: boolean; signed: boolean; hasPod: boolean }
export interface PoRef { id: string; no: string; date: string | null; status: string }
export interface StatusLine {
  categoryGroup: string | null;
  subCategory: string | null;
  qty: number;
  orderedQty: number;
  receivedQty: number;
  deliveredQty: number;
  grs: GrRef[];
  dos: DoRef[];
  pos?: PoRef[];
}

export interface Stage {
  items: number;
  ordered: number;
  toReceive: number;
  received: number;
  delivered: number;
  ready: boolean;
  grs: GrRef[];
  dos: DoRef[];
  pos: PoRef[];
}

const isOrdered = (l: StatusLine) => l.qty > 0 && l.orderedQty >= l.qty;
const needsReceipt = (l: StatusLine) => l.orderedQty > 0;
const isReceived = (l: StatusLine) => l.receivedQty >= Math.min(l.orderedQty, l.qty);
const isDelivered = (l: StatusLine) => l.deliveredQty >= l.qty;

function addOnce<T extends { id: string }>(list: T[], items: readonly T[]) {
  for (const x of items) if (!list.some((y) => y.id === x.id)) list.push(x);
}

export function stageOf(lines: readonly StatusLine[]): Stage {
  const toReceive = lines.filter(needsReceipt);
  const s: Stage = {
    items: lines.length,
    ordered: lines.filter(isOrdered).length,
    toReceive: toReceive.length,
    received: toReceive.filter(isReceived).length,
    delivered: lines.filter(isDelivered).length,
    ready: lines.length > 0 && lines.every((l) => isDelivered(l) && (!needsReceipt(l) || isReceived(l))),
    grs: [],
    dos: [],
    pos: [],
  };
  for (const l of lines) { addOnce(s.grs, l.grs); addOnce(s.dos, l.dos); addOnce(s.pos, l.pos ?? []); }
  s.pos.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.no.localeCompare(b.no));
  s.grs.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.no.localeCompare(b.no));
  s.dos.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '') || a.no.localeCompare(b.no));
  return s;
}

export function categoryStage(rows: readonly Stage[]): Stage {
  const withItems = rows.filter((r) => r.items > 0);
  const out: Stage = { items: 0, ordered: 0, toReceive: 0, received: 0, delivered: 0, ready: withItems.length > 0 && withItems.every((r) => r.ready), grs: [], dos: [], pos: [] };
  for (const r of withItems) {
    out.items += r.items; out.ordered += r.ordered; out.toReceive += r.toReceive; out.received += r.received; out.delivered += r.delivered;
    addOnce(out.grs, r.grs); addOnce(out.dos, r.dos); addOnce(out.pos, r.pos);
  }
  return out;
}

export function linesOf(lines: readonly StatusLine[], group: string, sub: string | null, subCodes: readonly string[]): StatusLine[] {
  return lines.filter((l) => l.categoryGroup === group
    && (sub === null ? !l.subCategory || !subCodes.includes(l.subCategory) : l.subCategory === sub));
}

export function isLate(s: Stage, plannedDelivery: string | null, today: string): boolean {
  return !!plannedDelivery && plannedDelivery < today && s.items > 0 && !s.ready;
}

export function stageText(s: Stage): string {
  if (s.items === 0) return '';
  return `${s.items} item${s.items === 1 ? '' : 's'} · ${s.ordered} ordered · ${s.received} of ${s.toReceive} received · ${s.delivered} delivered`;
}
