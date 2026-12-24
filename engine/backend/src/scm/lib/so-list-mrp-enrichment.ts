import { readinessLinesByDoc } from './so-line-effective-stock';
import { attachLineCategories } from './so-readiness-category';
import { summariseReadiness } from './so-readiness';
import { unionSoLineChips, type ReadySourceChip } from './source-po-trace';
import { derivePlanningState } from '../routes/delivery-planning';

export type SoListMrpEnrichment = {
  sourcePoReady: string[];
  sourcePoAdj: boolean;
  stockRemark: string;
  isMainReady: boolean;
  planningState: string;
};

export const SO_LIST_MRP_ENRICHMENT_KEYS = [
  'sourcePoReady',
  'sourcePoAdj',
  'stockRemark',
  'isMainReady',
  'planningState',
] as const satisfies readonly (keyof SoListMrpEnrichment)[];

type _KeysCoverPayload = keyof SoListMrpEnrichment extends (typeof SO_LIST_MRP_ENRICHMENT_KEYS)[number] ? true : never;
const _keysCoverPayload: _KeysCoverPayload = true;
void _keysCoverPayload;

export type EnrichmentItem = {
  id: string;
  doc_no: string;
  item_group: string | null;
  item_code: string | null;
  stock_status: string | null;
  cancelled?: boolean | null;
  warehouse_id?: string | null;
};

export type EnrichmentHeader = {
  status: string | null;
  storedOverride: string | null;
  effectiveDD: string | null;
};

export function assembleSoListMrpEnrichment(input: {
  docNos: string[];
  items: EnrichmentItem[];
  coverage: Map<string, { source: string }> | null;
  categoryByCode: ReadonlyMap<string, string>;
  readyByItem: Map<string, ReadySourceChip[]>;
  fullyShippedItemIds: Set<string>;
  headers: Map<string, EnrichmentHeader>;
  delivered: Map<string, number>;
  remaining: Map<string, number>;
  today: string;
  processedDocs: ReadonlySet<string> | null;
  nonSellingWarehouseIds: ReadonlySet<string> | null;
}): Map<string, SoListMrpEnrichment> {
  const {
    docNos, items, coverage, categoryByCode, readyByItem,
    fullyShippedItemIds, headers, delivered, remaining, today, processedDocs,
    nonSellingWarehouseIds,
  } = input;

  const readyUnion = unionSoLineChips(
    items.map((it) => ({ id: it.id, docNo: it.doc_no })),
    new Map(),
    readyByItem,
    fullyShippedItemIds,
  );

  const linesByDoc = readinessLinesByDoc(items, coverage, processedDocs, nonSellingWarehouseIds);
  attachLineCategories(linesByDoc.values(), categoryByCode);

  const out = new Map<string, SoListMrpEnrichment>();
  for (const docNo of docNos) {
    const lines = linesByDoc.get(docNo) ?? [];
    const readiness = summariseReadiness(lines);
    const hdr = headers.get(docNo);
    const planningState = derivePlanningState({
      storedOverride: hdr?.storedOverride ?? null,
      status: hdr?.status ?? null,
      readiness: { isShipReady: readiness.isShipReady },
      delivered: delivered.get(docNo) ?? 0,
      remaining: remaining.get(docNo) ?? 0,
      effectiveDD: hdr?.effectiveDD ?? null,
      today,
    });
    const ru = readyUnion.get(docNo);
    out.set(docNo, {
      sourcePoReady: ru?.pos ?? [],
      sourcePoAdj: ru?.adj ?? false,
      stockRemark: readiness.stockRemark,
      isMainReady: readiness.isMainReady,
      planningState,
    });
  }
  return out;
}
