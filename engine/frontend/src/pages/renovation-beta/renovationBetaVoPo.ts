import { api } from "../../api/client";

export type VoBucket = "pending" | "approved" | "closed";
export type GoesTo = "po" | "client" | "works";

export interface VoLine {
  itemCode: string | null;
  description: string;
  room: string | null;
  qty: number;
  measure: string | null;
  amountSen: number | null;
  change: "add" | "deduct" | "change";
  lineQty?: number | null;
  goesTo: GoesTo;
  categoryCode: string | null;
  subCode: string | null;
  fromItemCode: string | null;
  changes?: string[];
  facets?: Array<{ kind: VoChangeKind; from: string | null; to: string | null }>;
  changeLabels?: string[];
}

export type VoChangeKind = "added" | "removed" | "sku" | "qty" | "price" | "options" | "remark" | "changed";

export interface VoRow {
  key: string;
  label: string;
  source: "amendment" | "renovation";
  no: string;
  soDocNo: string;
  title: string | null;
  topic?: string;
  status: string;
  statusLabel: string;
  bucket: VoBucket;
  date: string | null;
  raisedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  /** Recorded and applied at once, no approver (a sales order VO). */
  recorded?: boolean;
  netSen: number | null;
  href: string;
  lines: VoLine[];
}

export interface VoAnswer {
  so: { docNo: string; renovation: boolean } | null;
  finance: boolean;
  vos: VoRow[];
  counts: { pending: number; approved: number; closed: number };
  totals: { addedSen: number; deductedSen: number; netSen: number; pendingNetSen: number } | null;
  /** The caller's role sees only some product categories: VO lines of the others are left out by the server. */
  categoryRestricted: boolean;
}

export type GrState = "yes" | "part" | "no";

export interface PoLine {
  id: string;
  poId: string;
  poNumber: string;
  poStatus: string;
  supplierName: string | null;
  categoryCode: string | null;
  categoryLabel: string;
  categorySort: number;
  subCode: string | null;
  subLabel: string;
  subSort: number;
  product: string;
  sku: string;
  uom: string;
  qty: number;
  area: string | null;
  poDate: string | null;
  deliveryDate: string | null;
  gr: GrState;
  delivered: boolean;
}

export interface PoAnswer {
  lines: PoLine[];
  counts: { pos: number; lines: number; received: number; delivered: number; cancelled: number };
  /** The caller's role sees only some product categories: lines of the others are left out by the server. */
  categoryRestricted: boolean;
}

export interface ClientItem {
  key: string;
  soDocNo?: string;
  soItemId?: string | null;
  itemCode: string | null;
  description: string;
  categoryCode?: string | null;
  subCode?: string | null;
  categoryLabel: string;
  categorySort?: number;
  subLabel: string;
  subSort?: number;
  area: string | null;
  qty: number;
  measure: string | null;
  uom: string | null;
  photoKeys?: string[];
  skuPhotos?: Array<{ productId: string; key: string; thumbKey: string | null }>;
  photos?: Array<{ ref: string; from: "line" | "sku" }>;
  voNo?: string | null;
  poId?: string;
  supplierCode?: string | null;
  poNumber?: string;
  orderOn?: string | null;
  deliverOn?: string | null;
}

export interface ClientAnswer {
  items: ClientItem[];
  /** The caller's role sees only some product categories: items of the others are left out by the server. */
  categoryRestricted: boolean;
}

export interface ClientPublicAnswer { company: string | null; project: string; expiresAt: string; items: ClientItem[] }

const B = "/api/beta";

export const voPoApi = {
  vo: (projectId: number): Promise<VoAnswer> => api.get<VoAnswer>(`${B}/projects/${projectId}/vo`),
  po: (projectId: number): Promise<PoAnswer> => api.get<PoAnswer>(`${B}/projects/${projectId}/po`),
  clientPo: (projectId: number): Promise<ClientAnswer> => api.get<ClientAnswer>(`${B}/projects/${projectId}/client-po`),
  clientLink: (projectId: number): Promise<{ token: string; expiresAt: string }> =>
    api.post<{ token: string; expiresAt: string }>(`${B}/projects/${projectId}/client-link`, {}),
};

export function skuPhotoPath(productId: string, key: string): string {
  return `/api/scm/mfg-products/${encodeURIComponent(productId)}/photo/${encodeURIComponent(key)}`;
}

export function clientPhotoUrl(apiBase: string, token: string, ref: string, thumb: boolean): string {
  return `${apiBase}/api/public/beta-client/${encodeURIComponent(token)}/photos/${ref}${thumb ? "?thumb=1" : ""}`;
}

export function clientLinkUrl(origin: string, token: string): string {
  return `${origin}/cpo/${token}`;
}

export interface Group<T> { key: string; label: string; items: T[] }
export interface CategoryGroup<T> extends Group<T> { subs: Array<Group<T>>; count: number }

export function byCategory<T extends { categoryLabel: string; categorySort?: number; subLabel: string; subSort?: number }>(items: readonly T[]): Array<CategoryGroup<T>> {
  const cats = new Map<string, { sort: number; subs: Map<string, { sort: number; items: T[] }> }>();
  for (const i of items) {
    const c = cats.get(i.categoryLabel) ?? { sort: i.categorySort ?? 999, subs: new Map() };
    const s = c.subs.get(i.subLabel) ?? { sort: i.subSort ?? 999, items: [] };
    s.items.push(i);
    c.subs.set(i.subLabel, s);
    cats.set(i.categoryLabel, c);
  }
  return [...cats.entries()]
    .sort((a, b) => a[1].sort - b[1].sort || a[0].localeCompare(b[0]))
    .map(([label, c]) => {
      const subs = [...c.subs.entries()]
        .sort((a, b) => a[1].sort - b[1].sort || a[0].localeCompare(b[0]))
        .map(([sl, s]) => ({ key: `${label}/${sl}`, label: sl, items: s.items }));
      return { key: label, label, items: subs.flatMap((s) => s.items), subs, count: subs.reduce((n, s) => n + s.items.length, 0) };
    });
}

export function byArea<T extends { area: string | null }>(items: readonly T[]): Array<Group<T>> {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = i.area?.trim() || "";
    m.set(k, [...(m.get(k) ?? []), i]);
  }
  return [...m.entries()]
    .sort((a, b) => (a[0] === "" ? 1 : b[0] === "" ? -1 : a[0].localeCompare(b[0])))
    .map(([k, items]) => ({ key: k || "-", label: k || "No area", items }));
}

export function voChangeKind(l: Pick<VoLine, "facets" | "change">): VoChangeKind {
  return l.facets?.[0]?.kind ?? (l.change === "add" ? "added" : l.change === "deduct" ? "removed" : "changed");
}

export function voChangeLabels(l: Pick<VoLine, "changeLabels" | "facets" | "change">): string[] {
  if (l.changeLabels?.length) return l.changeLabels;
  const k = voChangeKind(l);
  return [k === "added" ? "Added" : k === "removed" ? "Removed" : "Changed"];
}

export function signedQty(l: Pick<VoLine, "qty" | "measure" | "change"> & { lineQty?: number | null }): string {
  if (l.measure) return `${l.change === "deduct" ? "-" : "+"}${l.measure}`;
  if (l.qty === 0) return l.lineQty != null && l.lineQty !== 0 ? String(l.lineQty) : "0";
  return l.qty > 0 ? `+${l.qty}` : String(l.qty);
}
