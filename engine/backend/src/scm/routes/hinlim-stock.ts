import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, scopeToCompany } from '../lib/companyScope';
import { fetchHinlimStock, type HinlimStockRow } from '../lib/hinlim-api';
import { pickSnapshotAction, type HinlimStockSnapshot } from '../lib/hinlim-stock-snapshot';
import { primaryPhotosFor } from './mfg-product-photos';
import type { Env, Variables } from '../env';

const HINLIM_SUPPLIER_CODE = '400-H004';
const PRODUCT_CODE_CHUNK = 200;
const HINLIM_STOCK_KEEP_SECONDS = 24 * 60 * 60;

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
    await kv.put(snapshotKey(companyId), JSON.stringify(snapshot), { expirationTtl: HINLIM_STOCK_KEEP_SECONDS });
  } catch (kvError) {
    console.warn('hinlim-stock cache write failed', kvError);
  }
}

type HinlimStockContext = Context<{ Bindings: Env; Variables: Variables }>;
type HinlimLogin = { user: string; password: string };
type SnapshotResult =
  | { status: 'ok'; snapshot: HinlimStockSnapshot }
  | { status: 'failed'; httpStatus: 500 | 502; message: string };

async function loadHinlimIds(requestContext: HinlimStockContext): Promise<{ status: 'ok'; hinlimIds: string[] } | { status: 'failed'; message: string }> {
  const sb = requestContext.get('supabase');
  const { data: supplierRows, error: supplierError } = await scopeToCompany(
    sb.from('suppliers').select('id').ilike('code', HINLIM_SUPPLIER_CODE),
    requestContext,
  );
  if (supplierError) return { status: 'failed', message: supplierError.message };
  const supplierIds = supplierRows.map((supplierRow: { id: string }) => supplierRow.id);
  if (supplierIds.length === 0) return { status: 'ok', hinlimIds: [] };

  const { data: bindingRows, error: bindingError } = await scopeToCompany(
    sb.from('supplier_material_bindings').select('supplier_sku').in('supplier_id', supplierIds),
    requestContext,
  );
  if (bindingError) return { status: 'failed', message: bindingError.message };
  const hinlimIds = [...new Set(
    bindingRows
      .map((bindingRow: { supplier_sku: string | null }) => bindingRow.supplier_sku?.trim() ?? '')
      .filter((hinlimId: string) => hinlimId.length > 0),
  )];
  return { status: 'ok', hinlimIds };
}

type HinlimProductPhoto = { productCode: string; photoUrl: string; thumbUrl: string | null };
type HinlimStockRowWithPhoto = HinlimStockRow & { productCode: string | null; photoUrl: string | null; thumbUrl: string | null };

async function loadPhotosByHinlimId(requestContext: HinlimStockContext): Promise<Map<string, HinlimProductPhoto>> {
  const photosByHinlimId = new Map<string, HinlimProductPhoto>();
  const sb = requestContext.get('supabase');
  const companyId = activeCompanyId(requestContext);
  if (companyId == null) return photosByHinlimId;
  const { data: supplierRows, error: supplierError } = await scopeToCompany(
    sb.from('suppliers').select('id').ilike('code', HINLIM_SUPPLIER_CODE),
    requestContext,
  );
  if (supplierError) throw new Error(supplierError.message);
  const supplierIds = supplierRows.map((supplierRow: { id: string }) => supplierRow.id);
  if (supplierIds.length === 0) return photosByHinlimId;

  const { data: bindingRows, error: bindingError } = await scopeToCompany(
    sb.from('supplier_material_bindings').select('supplier_sku, item_code').in('supplier_id', supplierIds).eq('material_kind', 'mfg_product'),
    requestContext,
  );
  if (bindingError) throw new Error(bindingError.message);
  const productCodes = [...new Set(bindingRows.map((bindingRow: { item_code: string }) => bindingRow.item_code))];
  const productIdByCode = new Map<string, string>();
  for (let start = 0; start < productCodes.length; start += PRODUCT_CODE_CHUNK) {
    const { data: productRows, error: productError } = await scopeToCompany(
      sb.from('mfg_products').select('id, code').in('code', productCodes.slice(start, start + PRODUCT_CODE_CHUNK)),
      requestContext,
    );
    if (productError) throw new Error(productError.message);
    for (const productRow of productRows as { id: string; code: string }[]) productIdByCode.set(productRow.code, productRow.id);
  }

  const photoResult = await primaryPhotosFor(sb, [...productIdByCode.values()], companyId);
  if (!photoResult.ok) throw new Error(photoResult.reason);
  for (const bindingRow of bindingRows as { supplier_sku: string | null; item_code: string }[]) {
    const hinlimId = bindingRow.supplier_sku?.trim() ?? '';
    const productId = productIdByCode.get(bindingRow.item_code);
    const photo = productId ? photoResult.byProduct.get(productId) : undefined;
    if (!hinlimId || !photo || photosByHinlimId.has(hinlimId)) continue;
    photosByHinlimId.set(hinlimId, { productCode: bindingRow.item_code, photoUrl: photo.url, thumbUrl: photo.thumbUrl });
  }
  return photosByHinlimId;
}

// Photos are joined on every answer, not stored in the cached snapshot, so a photo added to a product shows without a Hin Lim refresh.
async function withProductPhotos(requestContext: HinlimStockContext, snapshot: HinlimStockSnapshot) {
  let photosByHinlimId = new Map<string, HinlimProductPhoto>();
  try {
    photosByHinlimId = await loadPhotosByHinlimId(requestContext);
  } catch (photoError) {
    console.warn('hinlim-stock photo read failed', photoError);
  }
  const rows: HinlimStockRowWithPhoto[] = snapshot.rows.map((row) => {
    const photo = photosByHinlimId.get(row.hinlimId);
    return { ...row, productCode: photo?.productCode ?? null, photoUrl: photo?.photoUrl ?? null, thumbUrl: photo?.thumbUrl ?? null };
  });
  return { ...snapshot, rows };
}

async function buildFreshSnapshot(requestContext: HinlimStockContext, login: HinlimLogin): Promise<SnapshotResult> {
  const idsResult = await loadHinlimIds(requestContext);
  if (idsResult.status === 'failed') return { status: 'failed', httpStatus: 500, message: idsResult.message };
  if (idsResult.hinlimIds.length === 0) return { status: 'ok', snapshot: { rows: [], fetchedAt: new Date().toISOString() } };
  try {
    const rows = await fetchHinlimStock(login, idsResult.hinlimIds);
    const snapshot: HinlimStockSnapshot = { rows, fetchedAt: new Date().toISOString() };
    await writeSnapshot(requestContext.env.SESSION_CACHE, activeCompanyId(requestContext), snapshot);
    return { status: 'ok', snapshot };
  } catch (hinlimError) {
    const reason = hinlimError instanceof Error ? hinlimError.message : String(hinlimError);
    return { status: 'failed', httpStatus: 502, message: `Hinlim did not answer: ${reason}` };
  }
}

export const hinlimStock = new Hono<{ Bindings: Env; Variables: Variables }>();
hinlimStock.use('*', supabaseAuth);

hinlimStock.get('/', async (requestContext) => {
  const apiUser = requestContext.env.HINLIM_API_USER;
  const apiPassword = requestContext.env.HINLIM_API_PASSWORD;
  if (!apiUser || !apiPassword) {
    const message = 'The Hinlim API login is not set on this server (HINLIM_API_USER / HINLIM_API_PASSWORD).';
    return requestContext.json({ error: message, message }, 503);
  }
  const login: HinlimLogin = { user: apiUser, password: apiPassword };

  const isRefreshAsked = requestContext.req.query('refresh') === '1';
  const cachedSnapshot = await readSnapshot(requestContext.env.SESSION_CACHE, activeCompanyId(requestContext));
  const snapshotAction = pickSnapshotAction(cachedSnapshot, isRefreshAsked, Date.now());
  if (cachedSnapshot && snapshotAction === 'serve') return requestContext.json(await withProductPhotos(requestContext, cachedSnapshot));
  if (cachedSnapshot && snapshotAction === 'serveAndRefresh') {
    requestContext.executionCtx.waitUntil(
      buildFreshSnapshot(requestContext, login).then((refreshResult) => {
        if (refreshResult.status === 'failed') console.warn('hinlim-stock background refresh failed', refreshResult.message);
      }),
    );
    return requestContext.json(await withProductPhotos(requestContext, cachedSnapshot));
  }

  const freshResult = await buildFreshSnapshot(requestContext, login);
  if (freshResult.status === 'failed') {
    return requestContext.json({ error: freshResult.message, message: freshResult.message }, freshResult.httpStatus);
  }
  return requestContext.json(await withProductPhotos(requestContext, freshResult.snapshot));
});
