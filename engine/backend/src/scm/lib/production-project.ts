/* The project each item of a production order is for: scm.v_production_line_projects is the one rule (its sales order's,
 * else its purchase order line's, else the one chosen on it, else the order's). The order's raw materials belong to the
 * whole order and keep to production_orders.project_id. */
import type { Variables } from '../env';
import { scopeToCompanyIdOrOpen } from './companyScope';
import { chunkIn } from './paginate-all';

type Sb = Variables['supabase'];
type CompanyId = number | null | undefined;

export const SEVERAL_PROJECTS = 'Several projects';

export type ProductionLineProject = {
  production_item_id: string; production_order_id: string;
  project_id: number | null; project_from: 'sales order' | 'purchase order' | 'line' | 'order' | null;
};

export async function readProductionLineProjects(sb: Sb, companyId: CompanyId, orderIds: readonly string[]): Promise<{ lines: ProductionLineProject[]; error: string | null }> {
  const read = await chunkIn<ProductionLineProject>([...new Set(orderIds)], (batch, from, to) =>
    scopeToCompanyIdOrOpen(sb.from('v_production_line_projects')
      .select('production_item_id, production_order_id, project_id, project_from').in('production_order_id', batch), companyId)
      .order('production_item_id').range(from, to));
  return read.error ? { lines: [], error: read.error.message } : { lines: read.data, error: null };
}

/** The production orders with an item for any of these projects. */
export async function productionOrderIdsByLineProject(sb: Sb, companyId: CompanyId, projectIds: readonly number[]): Promise<{ ids: string[]; error: string | null }> {
  const read = await chunkIn<{ production_order_id: string }, number>([...new Set(projectIds)], (batch, from, to) =>
    scopeToCompanyIdOrOpen(sb.from('v_production_line_projects').select('production_item_id, production_order_id').in('project_id', batch), companyId)
      .order('production_item_id').range(from, to));
  return read.error ? { ids: [], error: read.error.message } : { ids: [...new Set(read.data.map((line) => line.production_order_id))], error: null };
}

type OrderHead = { id: string; project_id?: unknown };

/** The projects each order's items are for, each once; the order's own while its items name none. */
export function projectIdsOfOrders(orders: readonly OrderHead[], lines: ReadonlyArray<Pick<ProductionLineProject, 'production_order_id' | 'project_id'>>): Map<string, number[]> {
  const named = new Map<string, Set<number>>();
  for (const line of lines) {
    if (line.project_id == null) continue;
    named.set(line.production_order_id, (named.get(line.production_order_id) ?? new Set<number>()).add(Number(line.project_id)));
  }
  return new Map(orders.map((order) => {
    const own = order.project_id == null ? [] : [Number(order.project_id)];
    return [order.id, [...(named.get(order.id) ?? own)]];
  }));
}

/** The projects each listed order is for. Only its label: a failed read falls back to the order's own project. */
export async function projectsOfOrders(sb: Sb, companyId: CompanyId, orders: readonly OrderHead[]): Promise<Map<string, number[]>> {
  const read = await readProductionLineProjects(sb, companyId, orders.map((order) => order.id));
  if (read.error) console.error("[production-orders list] item projects not read; the order's own is shown", read.error);
  return projectIdsOfOrders(orders, read.lines);
}

/** What a list writes for an order's project. */
export function projectLabelOf(projectIds: readonly number[], labels: ReadonlyMap<number, string | null>): string | null {
  if (projectIds.length > 1) return SEVERAL_PROJECTS;
  const only = projectIds.at(0);
  return only === undefined ? null : labels.get(only) ?? null;
}
