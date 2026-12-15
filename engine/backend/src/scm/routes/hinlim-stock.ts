import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, scopeToCompany } from '../lib/companyScope';
import { fetchHinlimStock, type HinlimStockRow } from '../lib/hinlim-api';
import type { Env, Variables } from '../env';

const HINLIM_SUPPLIER_CODE = '400-H004';
const HINLIM_STOCK_CACHE_TTL_SECONDS = 15 * 60;
const MIN_REFRESH_GAP_MS = 60_000;

type HinlimStockSnapshot = { rows: HinlimStockRow[]; fetchedAt: string };

const snapshotKey = (companyId: number): string => `hinlim-stock:v1:${companyId}`;

async function readSnapshot(kv: KVNamespace | undefined, companyId: number | undefined): Promise<HinlimStockSnapshot | null> {
  if (!kv || companyId === undefined) return null;
  try {
    return await kv.get<HinlimStockSnapshot>(snapshotKey(companyId), 'json');
  } catch (kvError) {
    console.warn('hinlim-stock cache read failed', kvError);
    return null;
  }
}

async function writeSnapshot(kv: KVNamespace | undefined, companyId: number | undefined, snapshot: HinlimStockSnapshot): Promise<void> {
  if (!kv || companyId === undefined) return;
  try {
    await kv.put(snapshotKey(companyId), JSON.stringify(snapshot), { expirationTtl: HINLIM_STOCK_CACHE_TTL_SECONDS });
  } catch (kvError) {
    console.warn('hinlim-stock cache write failed', kvError);
  }
}

const isRecent = (snapshot: HinlimStockSnapshot): boolean => Date.now() - Date.parse(snapshot.fetchedAt) < MIN_REFRESH_GAP_MS;

export const hinlimStock = new Hono<{ Bindings: Env; Variables: Variables }>();
hinlimStock.use('*', supabaseAuth);

hinlimStock.get('/', async (requestContext) => {
  const apiUser = requestContext.env.HINLIM_API_USER;
  const apiPassword = requestContext.env.HINLIM_API_PASSWORD;
  if (!apiUser || !apiPassword) {
    const message = 'The Hinlim API login is not set on this server (HINLIM_API_USER / HINLIM_API_PASSWORD).';
    return requestContext.json({ error: message, message }, 503);
  }

  const kv = requestContext.env.SESSION_CACHE;
  const companyId = activeCompanyId(requestContext);
  const isRefreshAsked = requestContext.req.query('refresh') === '1';
  const cachedSnapshot = await readSnapshot(kv, companyId);
  if (cachedSnapshot && (!isRefreshAsked || isRecent(cachedSnapshot))) return requestContext.json(cachedSnapshot);

  const sb = requestContext.get('supabase');
  const { data: supplierRows, error: supplierError } = await scopeToCompany(
    sb.from('suppliers').select('id').ilike('code', HINLIM_SUPPLIER_CODE),
    requestContext,
  );
  if (supplierError) return requestContext.json({ error: supplierError.message }, 500);
  const supplierIds = supplierRows.map((supplierRow: { id: string }) => supplierRow.id);
  if (supplierIds.length === 0) return requestContext.json({ rows: [], fetchedAt: new Date().toISOString() });

  const { data: bindingRows, error: bindingError } = await scopeToCompany(
    sb.from('supplier_material_bindings').select('supplier_sku').in('supplier_id', supplierIds),
    requestContext,
  );
  if (bindingError) return requestContext.json({ error: bindingError.message }, 500);
  const hinlimIds = [...new Set(
    bindingRows
      .map((bindingRow: { supplier_sku: string | null }) => bindingRow.supplier_sku?.trim() ?? '')
      .filter((hinlimId: string) => hinlimId.length > 0),
  )];

  try {
    const rows = await fetchHinlimStock({ user: apiUser, password: apiPassword }, hinlimIds);
    const snapshot: HinlimStockSnapshot = { rows, fetchedAt: new Date().toISOString() };
    await writeSnapshot(kv, companyId, snapshot);
    return requestContext.json(snapshot);
  } catch (hinlimError) {
    const reason = hinlimError instanceof Error ? hinlimError.message : String(hinlimError);
    const message = `Hinlim did not answer: ${reason}`;
    return requestContext.json({ error: message, message }, 502);
  }
});
