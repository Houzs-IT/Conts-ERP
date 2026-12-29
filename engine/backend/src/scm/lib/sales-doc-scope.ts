// ----------------------------------------------------------------------------
// Whose sales record a by-id or by-number address names (owner, 29 Dec 2026: a person sees only their own records).
// Every route that reaches a sales document, its files, photos or history asks here, so it gives the same answer as the
// document's own screen (lib/salesScope.ts). A hidden record answers as one that does not exist.
//
// A delivery order is also open to whoever runs it: the driver or helper crewed on it, and the warehouse that loads it.
// ----------------------------------------------------------------------------
import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import { hasPositionCapability } from '../../services/positionCapabilities';
import { isFleetPosition, resolvePositionPolicy } from '../../services/positionPolicy';
import { activeCompanyId } from './companyScope';
import { fetchDoCrewAssignment, scopeMatchesAssignment } from './deliveryScope';
import { canViewAllSales } from './houzs-perms';
import { quotationVisibleTo } from './renovation-quotation-scope';
import { doDocOutOfScope, resolveSalesScopeIds, salesDocOutOfScope } from './salesScope';

type C = Context<{ Bindings: Env; Variables: Variables }>;

export type SalesRecordType = 'sales_order' | 'delivery_order' | 'sales_invoice' | 'delivery_return' | 'quotation' | 'variation_order';

/** True when the caller may not see this sales order. */
export async function salesOrderHidden(c: C, docNo: string | null | undefined): Promise<boolean> {
  if (canViewAllSales(c)) return false;
  return doDocOutOfScope(c.get('supabase'), c.env, c.get('houzsUser')?.id, false, docNo);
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
  return !(await runsThisDelivery(c, doId));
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
  const table = type === 'delivery_order' ? 'delivery_orders' : type === 'sales_invoice' ? 'sales_invoices'
    : type === 'delivery_return' ? 'delivery_returns' : 'reno_variation_orders';
  const column = type === 'sales_invoice' || type === 'delivery_return' ? 'salesperson_id' : 'so_doc_no';
  const { data, error } = await sb.from(table).select(column).eq('id', id).maybeSingle();
  if (error || !data) return true;
  const value = (data as unknown as Record<string, string | null>)[column];
  if (type === 'delivery_order') return deliveryOrderHidden(c, id, value);
  if (type === 'variation_order') return salesOrderHidden(c, value);
  return salesDocOutOfScope(sb, c.env, userId, false, value);
}
