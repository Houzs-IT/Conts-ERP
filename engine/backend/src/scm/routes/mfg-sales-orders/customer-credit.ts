import type { Hono } from 'hono';
import type { Env, Variables } from '../../env';
import { activeCompanyId, scopeToCompany } from '../../lib/companyScope';
import { getCustomerCreditBalance } from '../../lib/customer-credits';
import { canViewAllSales } from '../../lib/houzs-perms';
import { applySoScope, resolveSalesScopeIds } from '../../lib/salesScope';

/* GET /customer-credit/:debtorCode — moved out of mfg-sales-orders.ts, which calls this where the block
   stood, so registration order is unchanged. The body is moved verbatim and left
   unindented on purpose: source tests anchor on `\nmfgSalesOrders.<verb>(`. */
export function registerCustomerCreditRoutes(mfgSalesOrders: Hono<{ Bindings: Env; Variables: Variables }>): void {
/* Customer credit balance lookup — used by the New Sales Order form to flash
   "Customer has RM X credit available" once the operator picks the customer.
   Returns 0 (not 404) when there's no history yet. */
mfgSalesOrders.get('/customer-credit/:debtorCode', async (c) => {
  const sb = c.get('supabase');
  const debtorCode = c.req.param('debtorCode');
  /* A salesperson reads the credit of their own customers: one with no order they may see answers as one with none. */
  let mine = canViewAllSales(c);
  if (!mine) {
    const scope = await resolveSalesScopeIds(sb, c.env, c.get('houzsUser')?.id, false);
    const { data, error } = await applySoScope(scopeToCompany(sb.from('mfg_sales_orders').select('doc_no').eq('debtor_code', debtorCode), c), scope).limit(1);
    if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
    mine = data.length > 0;
  }
  const balance = mine ? await getCustomerCreditBalance(sb, debtorCode, activeCompanyId(c) ?? null) : 0;
  return c.json({ debtorCode, balanceSen: balance });
});
}
