import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { scopeToCompany } from '../lib/companyScope';
import { fetchHinlimStock } from '../lib/hinlim-api';
import type { Env, Variables } from '../env';

const HINLIM_SUPPLIER_CODE = '400-H004';

export const hinlimStock = new Hono<{ Bindings: Env; Variables: Variables }>();
hinlimStock.use('*', supabaseAuth);

hinlimStock.get('/', async (requestContext) => {
  const apiUser = requestContext.env.HINLIM_API_USER;
  const apiPassword = requestContext.env.HINLIM_API_PASSWORD;
  if (!apiUser || !apiPassword) {
    return requestContext.json({ error: 'The Hinlim API login is not set on this server (HINLIM_API_USER / HINLIM_API_PASSWORD).' }, 503);
  }

  const sb = requestContext.get('supabase');
  const { data: supplierRows, error: supplierError } = await scopeToCompany(
    sb.from('suppliers').select('id').ilike('code', HINLIM_SUPPLIER_CODE),
    requestContext,
  );
  if (supplierError) return requestContext.json({ error: supplierError.message }, 500);
  const supplierIds = (supplierRows ?? []).map((supplierRow: { id: string }) => supplierRow.id);
  if (supplierIds.length === 0) return requestContext.json({ rows: [], fetchedAt: new Date().toISOString() });

  const { data: bindingRows, error: bindingError } = await scopeToCompany(
    sb.from('supplier_material_bindings').select('supplier_sku').in('supplier_id', supplierIds),
    requestContext,
  );
  if (bindingError) return requestContext.json({ error: bindingError.message }, 500);
  const hinlimIds = [...new Set(
    (bindingRows ?? [])
      .map((bindingRow: { supplier_sku: string | null }) => bindingRow.supplier_sku?.trim() ?? '')
      .filter((hinlimId: string) => hinlimId.length > 0),
  )];

  try {
    const rows = await fetchHinlimStock({ user: apiUser, password: apiPassword }, hinlimIds);
    return requestContext.json({ rows, fetchedAt: new Date().toISOString() });
  } catch (hinlimError) {
    const reason = hinlimError instanceof Error ? hinlimError.message : String(hinlimError);
    return requestContext.json({ error: `Hinlim did not answer: ${reason}` }, 502);
  }
});
