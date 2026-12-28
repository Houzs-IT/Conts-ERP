import type { MrpSku, MrpLine, MrpResponse, SofaSet } from '../../vendor/scm/lib/mrp-queries';
import { allocSourceOf } from '../../vendor/shared/mrp-alloc-source';
import { rowBelongsToView, type MrpView } from './mrp-views';
import { sofaAccessoryRowsPerSo } from './mrp-sofa-accessory';
import { sortByText } from '../../vendor/scm/lib/sort-options';

export type ModelGroup = {
  groupKey: string;
  warehouseId: string | null;
  warehouseCode: string | null;
  warehouseName: string | null;
  itemCode: string;
  description: string | null;
  category: string | null;
  variants: MrpSku[];
  qtyNeeded: number;
  stock: number;
  poOutstanding: number;
  shortage: number;
};

export const WH_NONE = 'NOWH';
export const skuGroupKey = (s: MrpSku) => `${s.warehouseId ?? WH_NONE}|${s.itemCode}`;
export const rowKey = (s: MrpSku) => `${s.warehouseId ?? WH_NONE}|${s.itemCode}${s.variantKey}`;

const byEarliestDate = (a: string | null, b: string | null): number => {
  if (a === b) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return a < b ? -1 : 1;
};
const skuEarliestDelivery = (s: MrpSku): string | null =>
  s.lines.reduce<string | null>((min, l) => (l.deliveryDate && (min === null || l.deliveryDate < min) ? l.deliveryDate : min), null);
const byDeliveryThenShortage = (a: ModelGroup, b: ModelGroup): number => {
  const byDate = byEarliestDate(groupEarliestDate(a, 'delivery'), groupEarliestDate(b, 'delivery'));
  if (byDate !== 0) return byDate;
  if ((b.shortage > 0 ? 1 : 0) !== (a.shortage > 0 ? 1 : 0)) {
    return (b.shortage > 0 ? 1 : 0) - (a.shortage > 0 ? 1 : 0);
  }
  const wa = a.warehouseCode ?? a.warehouseName ?? '';
  const wb = b.warehouseCode ?? b.warehouseName ?? '';
  if (wa !== wb) return wa < wb ? -1 : 1;
  if (a.itemCode !== b.itemCode) return a.itemCode < b.itemCode ? -1 : 1;
  return (a.variants[0]?.variantLabel ?? '') < (b.variants[0]?.variantLabel ?? '') ? -1 : 1;
};

export function groupByModel(skus: MrpSku[]): ModelGroup[] {
  const map = new Map<string, ModelGroup>();
  for (const s of skus) {
    const gk = skuGroupKey(s);
    let g = map.get(gk);
    if (!g) {
      g = {
        groupKey: gk,
        warehouseId: s.warehouseId, warehouseCode: s.warehouseCode, warehouseName: s.warehouseName,
        itemCode: s.itemCode, description: s.description, category: s.category,
        variants: [], qtyNeeded: 0, stock: 0, poOutstanding: 0, shortage: 0,
      };
      map.set(gk, g);
    }
    g.variants.push(s);
    g.qtyNeeded += s.qtyNeeded;
    g.stock += s.stock;
    g.poOutstanding += s.poOutstanding;
    g.shortage += s.shortage;
  }
  const groups = [...map.values()];
  for (const g of groups) {
    g.variants.sort((a, b) =>
      byEarliestDate(skuEarliestDelivery(a), skuEarliestDelivery(b)) || ((a.variantLabel ?? '') < (b.variantLabel ?? '') ? -1 : 1));
  }
  return groups.sort(byDeliveryThenShortage);
}

export function sofaSetsToSkus(sets: SofaSet[]): MrpSku[] {
  const map = new Map<string, MrpSku>();
  for (const s of sets) {
    const realVariant = s.variantLabel ?? s.colour ?? '';
    const key = `${s.warehouseId ?? WH_NONE}|${s.soDocNo}|${s.itemCode}|${realVariant}`;
    let sku = map.get(key);
    if (!sku) {
      const main = s.suppliers.find((x) => x.isMain) ?? null;
      sku = {
        warehouseId: s.warehouseId, warehouseCode: s.warehouseCode, warehouseName: s.warehouseName,
        itemCode: s.itemCode,
        variantKey: `${s.soDocNo}::${realVariant}`,
        variantLabel: realVariant ? `${s.itemCode} · ${realVariant}` : s.itemCode,
        description: s.description, category: 'SOFA',
        qtyNeeded: 0, stock: 0, poOutstanding: 0, shortage: 0,
        mainSupplierCode: main?.code ?? null, mainSupplierName: main?.name ?? null,
        suppliers: s.suppliers, lines: [],
      };
      map.set(key, sku);
    }
    sku.qtyNeeded += s.qty;
    sku.poOutstanding += s.orderedQty;
    sku.shortage += s.shortageQty;
    sku.lines.push({
      soItemId: s.soItemId, soDocNo: s.soDocNo,
      lineNo: s.lineNo, createdAt: s.createdAt,
      debtorName: s.debtorName,
      projectId: s.projectId ?? null, projectCode: s.projectCode ?? null, projectName: s.projectName ?? null,
      customerState: s.customerState,
      soDate: s.soDate, deliveryDate: s.deliveryDate, processingDate: s.processingDate,
      orderByDate: s.orderByDate, qty: s.qty,
      source: allocSourceOf(s.shortageQty, s.poNumber), poNumber: s.poNumber, poEta: s.poEta,
      shortageQty: s.shortageQty,
      poSupplierId: s.poSupplierId, poSupplierName: s.poSupplierName,
    });
  }
  return [...map.values()];
}

function sofaComposition(codes: string[]): string {
  const parts = codes.map((c) => {
    const i = c.indexOf('-');
    return i > 0 ? { base: c.slice(0, i), mod: c.slice(i + 1) } : { base: '', mod: c };
  });
  const bases = new Set(parts.map((p) => p.base).filter(Boolean));
  if (bases.size === 1) return `${[...bases][0]}: ${parts.map((p) => p.mod).join(' + ')}`;
  return codes.join(' + ');
}

const soLineSeqCmp = (a: MrpLine | undefined, b: MrpLine | undefined): number => {
  const an = a?.lineNo, bn = b?.lineNo;
  const aHas = typeof an === 'number', bHas = typeof bn === 'number';
  if (aHas && bHas && an !== bn) return an! - bn!;
  if (aHas !== bHas) return aHas ? -1 : 1;
  const ac = a?.createdAt ?? '', bc = b?.createdAt ?? '';
  if (ac !== bc) return ac < bc ? -1 : 1;
  return 0;
};

export function groupBySo(skus: MrpSku[]): ModelGroup[] {
  const map = new Map<string, ModelGroup>();
  for (const s of skus) {
    const soDocNo = s.lines[0]?.soDocNo ?? '—';
    const gk = `${s.warehouseId ?? WH_NONE}|${soDocNo}`;
    let g = map.get(gk);
    if (!g) {
      g = {
        groupKey: gk,
        warehouseId: s.warehouseId, warehouseCode: s.warehouseCode, warehouseName: s.warehouseName,
        itemCode: soDocNo, description: null, category: 'SOFA',
        variants: [], qtyNeeded: 0, stock: 0, poOutstanding: 0, shortage: 0,
      };
      map.set(gk, g);
    }
    g.variants.push(s);
    g.qtyNeeded += s.qtyNeeded;
    g.stock += s.stock;
    g.poOutstanding += s.poOutstanding;
    g.shortage += s.shortage;
  }
  const groups = [...map.values()];
  for (const g of groups) {
    g.variants.sort((a, b) => soLineSeqCmp(a.lines[0], b.lines[0]) || (a.itemCode < b.itemCode ? -1 : a.itemCode > b.itemCode ? 1 : 0));
    g.description = sofaComposition(g.variants.map((v) => v.itemCode));
  }
  return groups.sort(byDeliveryThenShortage);
}

export function groupByVariant(skus: MrpSku[]): ModelGroup[] {
  const groups: ModelGroup[] = skus.map((s) => ({
    groupKey: rowKey(s),
    warehouseId: s.warehouseId, warehouseCode: s.warehouseCode, warehouseName: s.warehouseName,
    itemCode: s.itemCode, description: s.description, category: s.category,
    variants: [s],
    qtyNeeded: s.qtyNeeded, stock: s.stock, poOutstanding: s.poOutstanding, shortage: s.shortage,
  }));
  return groups.sort(byDeliveryThenShortage);
}

export type AccessoryRider = { sku: MrpSku; line: MrpLine };
export type AccessoryBySoDoc = Map<string, AccessoryRider[]>;

export type DateBasis = 'delivery' | 'orderBy' | 'processing' | 'soDate';
export type MrpFilters = {
  dateFrom: string;
  dateTo: string;
  dateBasis: DateBasis;
  onlyShort: boolean;
  search: string;
};

export const mrpProjectLabel = (l: Pick<MrpLine, 'projectCode' | 'projectName'>): string =>
  [l.projectCode, l.projectName].filter((x): x is string => Boolean(x && x.trim())).join(' · ');

export const groupDistinct = (g: ModelGroup, pick: (l: MrpLine) => string): string[] =>
  [...new Set(g.variants.flatMap((v) => v.lines.map(pick)).filter((x) => x.trim() !== ''))];

export const suppliersMainFirst = <T extends { isMain: boolean }>(suppliers: readonly T[]): T[] => [
  ...sortByText(suppliers.filter((s) => s.isMain)),
  ...sortByText(suppliers.filter((s) => !s.isMain)),
];

export const lineDateOf = (l: MrpLine, dateBasis: DateBasis): string | null =>
  dateBasis === 'processing' ? l.processingDate
  : dateBasis === 'soDate' ? l.soDate
  : dateBasis === 'orderBy' ? l.orderByDate
  : l.deliveryDate;

export const groupEarliestDate = (g: ModelGroup, dateBasis: DateBasis): string | null => {
  let earliest: string | null = null;
  for (const v of g.variants) {
    for (const l of v.lines) {
      const d = lineDateOf(l, dateBasis);
      if (d && (earliest === null || d < earliest)) earliest = d;
    }
  }
  return earliest;
};

export const lineInWindow = (l: MrpLine, filters: MrpFilters): boolean => {
  const d = lineDateOf(l, filters.dateBasis);
  if (!d) return false;
  const x = d.slice(0, 10);
  if (filters.dateFrom && x < filters.dateFrom) return false;
  if (filters.dateTo && x > filters.dateTo) return false;
  return true;
};

export function computeTabModels(
  data: MrpResponse | undefined,
  view: MrpView,
  filters: MrpFilters,
): {
  viewSkus: MrpSku[];
  models: ModelGroup[];
  displayModels: ModelGroup[];
  accessoryBySoDoc: AccessoryBySoDoc;
  forceOpen: boolean;
} {
  const isSofa = view.value === 'sofa';
  const tabSkus = isSofa
    ? [...sofaSetsToSkus(data?.sofaSets ?? []), ...sofaAccessoryRowsPerSo(data?.skus ?? [])]
    : (data?.skus ?? []).filter((s) => rowBelongsToView(view, s.category));

  const hasWindow = Boolean(filters.dateFrom || filters.dateTo);
  const viewSkus: MrpSku[] = tabSkus
    .map((s) => {
      if (!hasWindow) return s;
      const lines = s.lines.filter((l) => lineInWindow(l, filters));
      const qtyNeeded = lines.reduce((a, l) => a + l.qty, 0);
      const shortage = lines.reduce((a, l) => a + (l.source === 'shortage' ? l.shortageQty : 0), 0);
      return { ...s, lines, qtyNeeded, shortage };
    })
    .filter((s) => !hasWindow || s.lines.length > 0);

  const models = isSofa
    ? groupBySo(viewSkus)
    : view.value === 'bedframe'
      ? groupByVariant(viewSkus)
      : groupByModel(viewSkus);

  const sofaDocsInView = isSofa
    ? new Set(viewSkus.flatMap((s) => s.lines.map((l) => l.soDocNo)))
    : null;
  const accessoryBySoDoc: AccessoryBySoDoc = new Map();
  if (isSofa && sofaDocsInView) {
    for (const s of data?.skus ?? []) {
      if ((s.category ?? '').toUpperCase() !== 'ACCESSORY') continue;
      for (const l of s.lines) {
        if (l.source !== 'shortage' || l.shortageQty <= 0 || !l.soItemId) continue;
        if (!sofaDocsInView.has(l.soDocNo)) continue;
        if (hasWindow && !lineInWindow(l, filters)) continue;
        const arr = accessoryBySoDoc.get(l.soDocNo) ?? [];
        arr.push({ sku: s, line: l });
        accessoryBySoDoc.set(l.soDocNo, arr);
      }
    }
  }

  const shortModels = filters.onlyShort ? models.filter((m) => m.shortage > 0) : models;

  const searchQ = filters.search.trim().toLowerCase();
  const matchModel = (g: ModelGroup): boolean => {
    if (!searchQ) return true;
    const hay: string[] = [g.itemCode, g.description ?? ''];
    for (const v of g.variants) {
      hay.push(v.variantLabel ?? '', v.itemCode);
      for (const l of v.lines) hay.push(l.soDocNo, l.debtorName ?? '', mrpProjectLabel(l));
    }
    for (const { sku, line } of accessoryBySoDoc.get(g.itemCode) ?? []) {
      hay.push(sku.itemCode, sku.description ?? '', line.debtorName ?? '', mrpProjectLabel(line));
    }
    return hay.some((h) => h.toLowerCase().includes(searchQ));
  };
  const displayModels = searchQ ? shortModels.filter(matchModel) : shortModels;

  return { viewSkus, models, displayModels, accessoryBySoDoc, forceOpen: Boolean(searchQ) };
}
