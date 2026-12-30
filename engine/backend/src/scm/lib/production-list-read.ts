/* The production order list's filter: the Purchase Order list's (lib/po-list-read.ts), plus the tabs a status alone cannot
   say. Pending and In Progress turn on Start, Overdue on the plan finish. The list, its counts, its funnels and its export
   all read through here, so a tab means the same in each. */

import type { Variables } from '../env';
import { activeCompanyId, scopeToCompany, type CompanyScopeCtx } from './companyScope';
import { todayMyt } from './my-time';
import { chunkIn } from './paginate-all';
import { filterPoList, type PoListFilters } from './po-list-read';
import { escapeForOr } from './postgrest-search';
import { filterProductionTab, isProductionTab } from './renovation-production';
import { productionOrderIdsByLineProject } from './production-project';
import { projectIdsByText, SO_REF_MATCH_CAP } from './so-ref-search';

type Sb = Variables['supabase'];

export function filterProductionList<Q>(q: Q, f: PoListFilters, c: CompanyScopeCtx, validStatuses: ReadonlySet<string>): Q {
  if (!isProductionTab(f.status)) return filterPoList(q, f, c, validStatuses);
  return filterProductionTab(filterPoList(q, { ...f, status: null }, c, validStatuses), f.status, todayMyt());
}

// A production order holds no customer of its own: its lines point at SO lines, and the SO holds the customer and ref.
async function orderIdsByCustomerOrRef(sb: Sb, c: CompanyScopeCtx, s: string): Promise<string[]> {
  const sos = await scopeToCompany(
    sb.from('mfg_sales_orders').select('doc_no').or(`debtor_name.ilike.%${s}%,ref.ilike.%${s}%,customer_so_no.ilike.%${s}%`),
    c,
  ).limit(SO_REF_MATCH_CAP);
  if (sos.error) throw new Error(`Customer lookup failed: ${sos.error.message}`);
  const docNos = (sos.data as Array<{ doc_no: string | null }>).map((so) => so.doc_no).filter((docNo): docNo is string => !!docNo);
  if (docNos.length === 0) return [];
  const soLines = await chunkIn<{ id: string }>(docNos, (batch, from, to) =>
    sb.from('mfg_sales_order_items').select('id').in('doc_no', batch).order('id').range(from, to));
  if (soLines.error) throw new Error(`SO line lookup failed: ${soLines.error.message}`);
  if (soLines.data.length === 0) return [];
  const orderLines = await chunkIn<{ production_order_id: string }>(soLines.data.map((line) => line.id), (batch, from, to) =>
    sb.from('production_order_items').select('production_order_id').in('so_item_id', batch).order('id').range(from, to));
  if (orderLines.error) throw new Error(`Production line lookup failed: ${orderLines.error.message}`);
  return [...new Set(orderLines.data.map((line) => line.production_order_id).filter(Boolean))].slice(0, SO_REF_MATCH_CAP);
}

export async function withProductionSearch(sb: Sb, c: CompanyScopeCtx, f: PoListFilters): Promise<PoListFilters> {
  const s = escapeForOr(f.q ?? '');
  if (s.length < 2) return f;
  const [projectIds, orderIds] = await Promise.all([projectIdsByText(sb, f.q), orderIdsByCustomerOrRef(sb, c, s)]);
  const byLineProject = await productionOrderIdsByLineProject(sb, activeCompanyId(c), projectIds.map(Number));
  if (byLineProject.error) throw new Error(`Production line project lookup failed: ${byLineProject.error}`);
  return { ...f, projectIds, soRefPoIds: [...new Set([...f.soRefPoIds, ...orderIds, ...byLineProject.ids.slice(0, SO_REF_MATCH_CAP)])] };
}
