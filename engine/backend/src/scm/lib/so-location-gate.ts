import type { Context } from 'hono';
import type { Env, Variables } from '../env';
import type { SaveProblem } from '../shared/so-save-problems';
import { activeCompanyId, scopeToCompany } from './companyScope';
import { deriveSalesLocationFromState } from './sales-doc-derive';
import { soWarehouseIdForDoc } from './so-warehouse';

export const LOCATION_REQUIRED_COMPANY_CODES: readonly string[] = ['HOUZS'];

export function companyRequiresStockLocation(companyCode: unknown): boolean {
  const code = String(companyCode ?? '').trim().toUpperCase();
  if (!code) return false;
  return LOCATION_REQUIRED_COMPANY_CODES.includes(code);
}

export type SoLocationFacts = {
  companyCode: unknown;
  salesLocation: string | null | undefined;
  customerState: string | null | undefined;
};

export function soLocationProblem(facts: SoLocationFacts): SaveProblem | null {
  if (!companyRequiresStockLocation(facts.companyCode)) return null;
  if (String(facts.salesLocation ?? '').trim() !== '') return null;

  const state = String(facts.customerState ?? '').trim();
  if (!state) {
    return {
      code: 'so_state_required',
      message:
        'Pick the delivery State — it decides which warehouse this order ships from, '
        + 'and an order with no warehouse cannot be created.',
      field: 'State',
    };
  }
  return {
    code: 'so_state_unmapped',
    message:
      `${state} has no warehouse mapped, so this order has no stock location. `
      + 'Ask an administrator to map that State to a warehouse, then save again.',
    field: 'Sales Location',
  };
}

export async function soLocationProblemForDoc(
  sb: any,
  docNo: string,
  companyCode: unknown,
): Promise<SaveProblem | null> {
  if (!companyRequiresStockLocation(companyCode)) return null;
  const { data } = await sb
    .from('mfg_sales_orders')
    .select('sales_location, customer_state')
    .eq('doc_no', docNo)
    .maybeSingle();
  const h = (data ?? {}) as { sales_location?: string | null; customer_state?: string | null };
  return soLocationProblem({
    companyCode,
    salesLocation: h.sales_location ?? null,
    customerState: h.customer_state ?? null,
  });
}

export async function fillSoLocationFromState(
  sb: any,
  docNo: string,
  c: any,
): Promise<void> {
  try {
    const { data } = await scopeToCompany(sb.from('mfg_sales_orders')
      .select('sales_location, customer_state').eq('doc_no', docNo), c).maybeSingle();
    const h = (data ?? null) as { sales_location?: string | null; customer_state?: string | null } | null;
    if (!h || String(h.sales_location ?? '').trim() !== '' || !String(h.customer_state ?? '').trim()) return;
    const label = await deriveSalesLocationFromState(sb, h.customer_state, c);
    if (!label) return;
    const { error } = await scopeToCompany(sb.from('mfg_sales_orders').update({ sales_location: label }).eq('doc_no', docNo), c);
    if (error) return;
    const warehouseId = await soWarehouseIdForDoc(sb, docNo, activeCompanyId(c) ?? null);
    if (warehouseId) {
      await sb.from('mfg_sales_order_items').update({ warehouse_id: warehouseId }).eq('doc_no', docNo).is('warehouse_id', null);
    }
  } catch {
    /* the location gate that runs next names the problem */
  }
}

export async function soLocationProblemBeforeConfirm(c: Context<{ Bindings: Env; Variables: Variables }>, docNo: string): Promise<SaveProblem | null> {
  const sb = c.get('supabase');
  const companyCode = c.get('companyCode') ?? null;
  if (!companyRequiresStockLocation(companyCode)) return null;
  const { data, error } = await scopeToCompany(sb.from('mfg_sales_orders')
    .select('sales_location, customer_state').eq('doc_no', docNo), c).maybeSingle();
  if (error) throw new Error(`Could not read the order's location: ${error.message}`);
  const header = (data ?? {}) as { sales_location?: string | null; customer_state?: string | null };
  const customerState = header.customer_state ?? null;
  const salesLocation = header.sales_location?.trim() || (customerState ? await deriveSalesLocationFromState(sb, customerState, c) : null);
  return soLocationProblem({ companyCode, salesLocation, customerState });
}
