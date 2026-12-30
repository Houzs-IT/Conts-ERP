// ----------------------------------------------------------------------------
// Whose sales record a by-id or by-number address names (owner, 29 Dec 2026: a person sees only their own records).
// Every route that reaches a sales document, its files, photos or history asks here, so it gives the same answer as the
// document's own screen (lib/salesScope.ts). A hidden record answers as one that does not exist.
//
// A delivery order is also open to whoever runs it: the driver or helper crewed on it, the warehouse that loads it, and
// whoever handles a step of its renovation project (they add the site photos from the project page).
// ----------------------------------------------------------------------------
import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import type { Db } from '../../services/renovation/load';
import { teamPersonIds, teamProjectSql } from '../../services/renovation/teamScope';
import { hasPositionCapability } from '../../services/positionCapabilities';
import { isFleetPosition, resolvePositionPolicy } from '../../services/positionPolicy';
import { activeCompanyId } from './companyScope';
import { fetchDoCrewAssignment, scopeMatchesAssignment } from './deliveryScope';
import { canViewAllSales } from './houzs-perms';
import { chunkIn } from './paginate-all';
import { quotationVisibleTo, visibleQuotationIds } from './renovation-quotation-scope';
import { applySoScope, doDocOutOfScope, resolveSalesScopeIds, salesDocOutOfScope } from './salesScope';

type C = Context<{ Bindings: Env; Variables: Variables }>;

export type SalesRecordType = 'sales_order' | 'delivery_order' | 'sales_invoice' | 'delivery_return' | 'quotation' | 'variation_order';

/** Where a record says whose it is: its sales order, or its own salesperson. */
const RECORD_SCOPE = {
  delivery_order: { table: 'delivery_orders', column: 'so_doc_no' },
  variation_order: { table: 'reno_variation_orders', column: 'so_doc_no' },
  sales_invoice: { table: 'sales_invoices', column: 'salesperson_id' },
  delivery_return: { table: 'delivery_returns', column: 'salesperson_id' },
} as const;

/** True when the caller may not see this sales order. */
export async function salesOrderHidden(c: C, docNo: string | null | undefined): Promise<boolean> {
  if (canViewAllSales(c)) return false;
  return doDocOutOfScope(c.get('supabase'), c.env, c.get('houzsUser')?.id, false, docNo);
}

/** True when the caller, or someone reporting to them, handles a step of the order's renovation project: measure, 3D,
 *  2D, site or PO (owner, 11 Nov 2026; services/renovation/teamScope.ts). False when it cannot be read. */
export async function handlesTheProject(c: C, docNo: string | null | undefined): Promise<boolean> {
  const who = c.get('houzsUser');
  if (!who?.id || !docNo) return false;
  const { data, error } = await c.get('supabase').from('mfg_sales_orders').select('project_id').eq('doc_no', docNo).maybeSingle();
  const projectId = Number((data as { project_id?: number | string | null } | null)?.project_id ?? 0);
  if (error || !projectId) return false;
  try {
    const people = await teamPersonIds(c.env.DB as unknown as Db, Number(who.id), who.email);
    if (people.length === 0) return false;
    return !!(await c.env.DB.prepare(`SELECT 1 AS ok FROM projects p WHERE p.id = ? AND p.project_kind = 'renovation' AND ${teamProjectSql(people)}`)
      .bind(projectId).first());
  } catch (e) {
    console.error('[sales-doc-scope] project team read failed', e);
    return false;
  }
}

async function runsThisDelivery(c: C, doId: string): Promise<boolean> {
  const who = c.get('houzsUser');
  if (!who?.id) return false;
  if (hasPositionCapability(who, 'scm.do.load')) return true;
  const policy = resolvePositionPolicy(
    { position_name: who.position_name ?? null, department_name: who.department_name ?? null },
    who.position_policy ?? null,
  );
  if (policy.cohort === 'restricted' && !isFleetPosition(who.position_name ?? null, who.position_policy ?? null)) return true;
  const sb = c.get('supabase');
  const [drivers, helpers] = await Promise.all([
    sb.from('drivers').select('id').eq('user_id', Number(who.id)),
    sb.from('helpers').select('id').eq('user_id', Number(who.id)),
  ]);
  const ids = (rows: unknown) => new Set(((rows ?? []) as Array<{ id: string }>).map((r) => String(r.id)));
  const scope = { mode: 'self' as const, driverIds: ids(drivers.data), helperIds: ids(helpers.data) };
  if (scope.driverIds.size === 0 && scope.helperIds.size === 0) return false;
  return scopeMatchesAssignment(scope, await fetchDoCrewAssignment(sb, doId));
}

/** True when the caller may neither see the delivery order's sales order nor runs the delivery. */
export async function deliveryOrderHidden(c: C, doId: string, soDocNo: string | null | undefined): Promise<boolean> {
  if (!(await salesOrderHidden(c, soDocNo))) return false;
  return !(await runsThisDelivery(c, doId)) && !(await handlesTheProject(c, soDocNo));
}

/** Of these sales orders, the ones the caller may see. None when the read fails. */
export async function visibleSalesOrders(c: C, docNos: readonly string[]): Promise<Set<string>> {
  const nos = [...new Set(docNos)];
  if (canViewAllSales(c)) return new Set(nos);
  const sb = c.get('supabase');
  const scope = await resolveSalesScopeIds(sb, c.env, c.get('houzsUser')?.id, false);
  const { data, error } = await chunkIn<{ doc_no: string }>(nos, (batch, from, to) =>
    applySoScope(sb.from('mfg_sales_orders').select('doc_no').in('doc_no', batch), scope).order('doc_no').range(from, to));
  return new Set(error ? [] : data.map((r) => r.doc_no));
}

/** Of these records of one kind and company, the ids the caller may see, in a few reads however many there are. */
export async function visibleSalesRecords(c: C, type: SalesRecordType, ids: readonly string[], companyId: number): Promise<Set<string>> {
  if (canViewAllSales(c)) return new Set(ids);
  if (type === 'sales_order') return visibleSalesOrders(c, ids);
  const sb = c.get('supabase');
  const scope = (await resolveSalesScopeIds(sb, c.env, c.get('houzsUser')?.id, false)) ?? [];
  if (type === 'quotation') {
    const visible = new Set(await visibleQuotationIds(sb, companyId, scope));
    return new Set(ids.filter((id) => visible.has(id)));
  }
  const { table, column } = RECORD_SCOPE[type];
  const { data, error } = await chunkIn<Record<string, string | null>>(ids, (batch, from, to) =>
    sb.from(table).select<string, Record<string, string | null>>(`id, ${column}`).eq('company_id', companyId).in('id', batch).order('id').range(from, to));
  if (error) return new Set();
  const inScope = column === 'salesperson_id' ? new Set(scope) : await visibleSalesOrders(c, data.flatMap((r) => r[column] ?? []));
  return new Set(data.filter((r) => r[column] != null && inScope.has(r[column])).map((r) => String(r.id)));
}

/** The same question for a record known only by its id (a sales order by its number). One that cannot be read is
 *  hidden. `companyId` is the record's own company where the caller has it, else the active one. */
export async function salesRecordHidden(c: C, type: SalesRecordType, id: string, companyId?: number): Promise<boolean> {
  if (canViewAllSales(c)) return false;
  const sb = c.get('supabase');
  const userId = c.get('houzsUser')?.id;
  if (type === 'sales_order') return salesOrderHidden(c, id);
  if (type === 'quotation') {
    const scope = await resolveSalesScopeIds(sb, c.env, userId, false);
    return !(await quotationVisibleTo(sb, companyId ?? activeCompanyId(c) ?? 0, scope, id));
  }
  const { table, column } = RECORD_SCOPE[type];
  const { data, error } = await sb.from(table).select(column).eq('id', id).maybeSingle();
  if (error || !data) return true;
  const value = (data as unknown as Record<string, string | null>)[column];
  if (type === 'delivery_order') return deliveryOrderHidden(c, id, value);
  if (type === 'variation_order') return salesOrderHidden(c, value);
  return salesDocOutOfScope(sb, c.env, userId, false, value);
}
