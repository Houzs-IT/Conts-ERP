export type SoListMrpEnrichment = {
  sourcePoReady: string[];
  sourcePoAdj: boolean;
  stockRemark: string;
  isMainReady: boolean;
  planningState: string;
};

export type EnrichableSoRow = {
  doc_no?: string;
  source_po_union?: string[] | null;
  source_po_adj?: boolean;
  stock_remark?: string;
  is_main_ready?: boolean | null;
  planning_state?: string | null;
};

export const MRP_DERIVED_LIST_FIELD_MAP = {
  source_po_union: 'sourcePoReady',
  source_po_adj: 'sourcePoAdj',
  stock_remark: 'stockRemark',
  is_main_ready: 'isMainReady',
  planning_state: 'planningState',
} as const satisfies Partial<Record<keyof EnrichableSoRow, keyof SoListMrpEnrichment>>;

export type MrpDerivedListField = keyof typeof MRP_DERIVED_LIST_FIELD_MAP;

export const MRP_DERIVED_LIST_FIELDS = Object.keys(MRP_DERIVED_LIST_FIELD_MAP) as MrpDerivedListField[];

const chipCompare = (a: string, b: string): number =>
  a.localeCompare(b, undefined, { numeric: true });

export function applySoListMrpEnrichment<T extends EnrichableSoRow>(
  row: T,
  e: SoListMrpEnrichment | undefined,
): T {
  if (!e) return row;
  const shipped = (row.source_po_union ?? []).filter(Boolean);
  const merged = [...new Set([...shipped, ...e.sourcePoReady.filter(Boolean)])].sort(chipCompare);
  return {
    ...row,
    source_po_union: merged,
    source_po_adj: Boolean(row.source_po_adj) || e.sourcePoAdj,
    stock_remark: e.stockRemark,
    is_main_ready: e.isMainReady,
    planning_state: e.planningState,
  };
}
