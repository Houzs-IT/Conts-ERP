import type { OriginAssignment, DeliveredDo } from '../vendor/scm/lib/flow-queries';

export type PiListMrpEnrichment = {
  assigned_sos: OriginAssignment[];
  assigned_so_linked: boolean;
  assigned_so_provenance: OriginAssignment[];
  delivered_dos: DeliveredDo[];
};

export type EnrichablePiRow = {
  id?: string;
  assigned_sos?: OriginAssignment[];
  assigned_so_linked?: boolean;
  assigned_so_provenance?: OriginAssignment[];
  delivered_dos?: DeliveredDo[];
};

export const PI_MRP_DERIVED_LIST_FIELDS = [
  'assigned_sos',
  'assigned_so_linked',
  'assigned_so_provenance',
  'delivered_dos',
] as const satisfies ReadonlyArray<keyof PiListMrpEnrichment & keyof EnrichablePiRow>;

export type PiMrpDerivedListField = (typeof PI_MRP_DERIVED_LIST_FIELDS)[number];

export function applyPiListMrpEnrichment<T extends EnrichablePiRow>(
  row: T,
  e: PiListMrpEnrichment | undefined,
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
