import type { SoLineCoverage } from './sales-order-queries';

export type CoverageOverlayFields = {
  id?: string;
  stock_state?: 'stock' | 'po' | 'shortage' | null;
  coverage_po?: string | null;
  coverage_eta?: string | null;
  ready_source_pos?: Array<{ po: string | null; qty: number; kind: 'po' | 'adjustment' }>;
  stock_status?: string | null;
  stock_status_effective?: string | null;
  non_selling_warehouse?: { code: string | null; name: string | null; type: string | null; notice: string } | null;
};

export function overlaySoLineCoverage<T extends CoverageOverlayFields>(
  lines: readonly T[],
  coverage: readonly SoLineCoverage[] | undefined,
): T[] {
  if (!coverage?.length) return lines as T[];
  const byId = new Map<string, SoLineCoverage>();
  for (const c of coverage) byId.set(c.id, c);
  return lines.map((l) => {
    const cov = l.id ? byId.get(l.id) : undefined;
    if (!cov) return l;
    return {
      ...l,
      stock_state: cov.stock_state,
      coverage_po: cov.coverage_po,
      coverage_eta: cov.coverage_eta,
      ready_source_pos: cov.ready_source_pos,
      stock_status_effective: cov.stock_status_effective ?? l.stock_status_effective,
      stock_status: cov.stock_status_effective ?? l.stock_status,
      non_selling_warehouse: cov.non_selling_warehouse !== undefined
        ? cov.non_selling_warehouse
        : l.non_selling_warehouse,
    };
  });
}
