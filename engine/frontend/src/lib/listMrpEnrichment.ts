import type { OriginAssignment, DeliveredDo } from '../vendor/scm/lib/flow-queries';

export type ListMrpEnrichment = {
  assigned_sos: OriginAssignment[];
  assigned_so_linked: boolean;
  assigned_so_provenance: OriginAssignment[];
  delivered_dos: DeliveredDo[];
};

export type EnrichableMrpRow = {
  id?: string;
  assigned_sos?: OriginAssignment[];
  assigned_so_linked?: boolean;
  assigned_so_provenance?: OriginAssignment[];
  delivered_dos?: DeliveredDo[];
};

export const LIST_MRP_DERIVED_FIELDS = [
  'assigned_sos',
  'assigned_so_linked',
  'assigned_so_provenance',
  'delivered_dos',
] as const satisfies ReadonlyArray<keyof ListMrpEnrichment & keyof EnrichableMrpRow>;

export type MrpDerivedListField = (typeof LIST_MRP_DERIVED_FIELDS)[number];

export function applyListMrpEnrichment<T extends EnrichableMrpRow>(
  row: T,
  e: ListMrpEnrichment | undefined,
): T {
  if (!e) return row;
  return {
    ...row,
    assigned_sos: e.assigned_sos,
    assigned_so_linked: e.assigned_so_linked,
    assigned_so_provenance: e.assigned_so_provenance,
    delivered_dos: e.delivered_dos,
  };
}
