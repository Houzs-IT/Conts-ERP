import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { supabaseAuth } from '../middleware/auth';
import { findModelUsage, usageCheckFailedBody } from '../lib/sku-usage';
import { activeCompanyId, stampCompany, scopeToCompany,
  requireActiveCompanyId, scopeToCompanyId, NOT_THIS_COMPANY } from '../lib/companyScope';
import { canWriteScmConfig, canViewScmProductCost } from '../lib/houzs-perms';
import { PRODUCT_FINANCE_KEYS } from '../lib/finance-keys';
import { todayMyt } from '../lib/my-time';
import { baseKeyOf, deleteThumbFor, putOptionalThumb } from '../../services/photoThumbs';
import type { Env, Variables } from '../env';
import { pgrestIn } from '../lib/pgrest-in-list';
import { paginateAll } from '../lib/paginate-all';
import { variantCategoryOf } from '../lib/renovation-flow-rules';
import { categorySwapAllowed } from '../shared/category-swap';
import { moveModelCategory } from '../lib/model-category-move';
import { MFG_PRODUCT_CATEGORIES } from './mfg-products';
import { primaryPhotosFor } from './mfg-product-photos';
import { loadCategoryGroups } from './renovation-catalog-settings';
import { categoriesInGroup } from '../shared/renovation-catalog';

export const productModels = new Hono<{ Bindings: Env; Variables: Variables }>();

export const modelPhotoProxyHandler = async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const id = c.req.param('id');
  const rawKey = c.req.param('key');
  if (!id || !rawKey) return c.json({ error: 'bad_request' }, 400);
  const key = decodeURIComponent(rawKey);

  if (!c.env.SO_ITEM_PHOTOS) {
    return c.json({ error: 'photo_bucket_not_configured' }, 500);
  }

  const sb = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: model } = await sb
    .schema('scm')
    .from('product_models')
    .select('photo_url')
    .eq('id', id)
    .maybeSingle();
  if (!model) return c.json({ error: 'not_found' }, 404);
  const m = model as { photo_url: string | null };
  if (!m.photo_url || extractPhotoKey(m.photo_url, id) !== key) {
    return c.json({ error: 'photo_not_in_model' }, 404);
  }

  const obj = await c.env.SO_ITEM_PHOTOS.get(key);
  if (!obj) return c.json({ error: 'photo_not_found_in_r2' }, 404);

  return new Response(obj.body, {
    headers: {
      'content-type': obj.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
};
productModels.get('/:id/photo/:key', modelPhotoProxyHandler);

productModels.get('/:id/photo-gallery/:key', async (c) => {
  const id = c.req.param('id');
  const key = decodeURIComponent(c.req.param('key'));

  if (!c.env.SO_ITEM_PHOTOS) {
    return c.json({ error: 'photo_bucket_not_configured' }, 500);
  }
  if (!key.startsWith('product-model-photos/')) {
    return c.json({ error: 'gallery_key_invalid' }, 400);
  }

  const baseKey = baseKeyOf(key);

  const sb = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await sb
    .schema('scm')
    .from('product_model_photos')
    .select('id')
    .eq('model_id', id)
    .eq('r2_key', baseKey)
    .maybeSingle();
  if (!data) return c.json({ error: 'photo_not_in_model' }, 404);

  const obj = await c.env.SO_ITEM_PHOTOS.get(key);
  if (!obj) return c.json({ error: 'photo_not_found_in_r2' }, 404);

  const contentType = obj.httpMetadata?.contentType ?? 'application/octet-stream';
  return new Response(obj.body, {
    headers: {
      'content-type': contentType,
      'cache-control': 'public, max-age=31536000, immutable',
    },
  });
});

productModels.use('*', supabaseAuth);

const CATEGORIES = MFG_PRODUCT_CATEGORIES;

const knownCategory = async (c: Context<{ Bindings: Env; Variables: Variables }>, category: string): Promise<boolean> =>
  (CATEGORIES as readonly string[]).includes(category) || (await loadCategoryGroups(c.get('supabase'))).some((g) => g.code === category);

const CreateBody = z.object({
  branding:       z.string().trim().max(80).optional().nullable(),
  modelCode:      z.string().trim().min(1).max(32),
  name:           z.string().trim().min(1).max(200),
  category:       z.string().trim().toUpperCase().min(1),
  description:    z.string().trim().max(500).optional().nullable(),
  photoUrl:       z.string().trim().url().optional().nullable(),
  allowedOptions: z.record(z.unknown()).optional(),
  active:         z.boolean().optional(),
});

const PatchBody = z.object({
  branding:       z.string().trim().max(80).nullable().optional(),
  modelCode:      z.string().trim().min(1).max(32).optional(),
  name:           z.string().trim().min(1).max(200).optional(),
  category:       z.string().trim().toUpperCase().min(1).optional(),
  description:    z.string().trim().max(500).nullable().optional(),
  photoUrl:       z.string().trim().url().nullable().optional(),
  allowedOptions: z.record(z.unknown()).optional(),
  active:         z.boolean().optional(),
});

const COLS = 'id, branding, model_code, name, category, description, photo_url, allowed_options, active, created_at, updated_at';

export const listProductModelsHandler = async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const supabase = c.get('supabase');
  const category = c.req.query('category');

  const inGroup = category && (await knownCategory(c, category)) ? categoriesInGroup(category) : null;
  const { data, error } = await paginateAll((from, to) => {
    let q = scopeToCompany(supabase.from('product_models').select(COLS), c).order('category').order('model_code').order('id');
    if (inGroup) q = q.in('category', inGroup);
    return q.range(from, to);
  });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const rows = (data ?? []) as Array<Record<string, unknown> & { id: string }>;

  const counts = new Map<string, number>();
  if (rows.length > 0) {
    const wanted = new Set(rows.map((m) => m.id));
    const { data: skuRows } = await paginateAll((from, to) =>
      scopeToCompany(supabase.from('mfg_products').select('id, model_id').not('model_id', 'is', null), c)
        .order('id').range(from, to),
    );
    for (const r of (skuRows ?? []) as Array<{ model_id: string | null }>) {
      if (r.model_id && wanted.has(r.model_id)) counts.set(r.model_id, (counts.get(r.model_id) ?? 0) + 1);
    }
  }
  const models = rows.map((m) => ({ ...m, sku_count: counts.get(m.id) ?? 0 }));
  c.header('cache-control', 'private, max-age=60');
  c.header('vary', 'X-Company-Id');
  return c.json({ models });
};
productModels.get('/', listProductModelsHandler);

productModels.get('/by-code/:code', async (c) => {
  const code = c.req.param('code');
  const supabase = c.get('supabase');

  const { data: sku, error: skuErr } = await supabase
    .from('mfg_products')
    .select('model_id, category, sub_category')
    .eq('code', code)
    .eq('company_id', activeCompanyId(c))
    .limit(1)
    .maybeSingle();
  if (skuErr) {
    if (/relation .* does not exist/i.test(skuErr.message)) return c.json({ allowedOptions: null, category: null });
    return c.json({ error: 'load_failed', reason: skuErr.message }, 500);
  }
  const skuRow = sku as Record<string, unknown> | null;
  const category = variantCategoryOf(
    skuRow?.category != null ? String(skuRow.category) : null,
    (skuRow?.subCategory ?? skuRow?.sub_category) != null ? String(skuRow?.subCategory ?? skuRow?.sub_category) : null,
  );
  const modelId = (sku as Record<string, unknown> | null)?.modelId
    ?? (sku as Record<string, unknown> | null)?.model_id
    ?? null;
  if (!modelId) return c.json({ allowedOptions: null, category });

  const { data: model, error: modelErr } = await supabase
    .from('product_models')
    .select('allowed_options')
    .eq('id', modelId)
    .maybeSingle();
  if (modelErr) return c.json({ error: 'load_failed', reason: modelErr.message }, 500);
  const allowedOptions =
    (model as Record<string, unknown> | null)?.allowedOptions
    ?? (model as Record<string, unknown> | null)?.allowed_options
    ?? null;
  return c.json({ allowedOptions, category });
});

const BY_CODE_BATCH_MAX = 100;

productModels.get('/by-code-batch', async (c) => {
  const requested = c.req.queries('code') ?? [];
  const codes = [...new Set(requested.filter((x) => x.length > 0))];
  if (codes.length === 0) return c.json({ error: 'bad_request', reason: 'code is required' }, 400);
  if (codes.length > BY_CODE_BATCH_MAX) {
    return c.json({ error: 'bad_request', reason: `at most ${BY_CODE_BATCH_MAX} codes per request` }, 400);
  }

  const supabase = c.get('supabase');

  const allNull = () =>
    Object.fromEntries(codes.map((code) => [code, { allowedOptions: null, category: null }]));

  const { data: skus, error: skuErr } = await pgrestIn(supabase
    .from('mfg_products')
    .select('id, code, model_id, category, sub_category'), 'code', codes)
    .eq('company_id', activeCompanyId(c));
  if (skuErr) {
    if (/relation .* does not exist/i.test(skuErr.message)) return c.json({ results: allNull() });
    return c.json({ error: 'load_failed', reason: skuErr.message }, 500);
  }
  if (!skus) return c.json({ error: 'load_failed', reason: 'mfg_products read returned no rows' }, 500);

  const skuByCode = new Map<string, { productId: string | null; modelId: string | null; category: string | null }>();
  for (const r of skus as Array<Record<string, unknown>>) {
    if (r.code == null) continue;
    const modelId = r.modelId ?? r.model_id ?? null;
    skuByCode.set(String(r.code), {
      productId: r.id != null ? String(r.id) : null,
      modelId: modelId != null ? String(modelId) : null,
      category: variantCategoryOf(
        r.category != null ? String(r.category) : null,
        (r.subCategory ?? r.sub_category) != null ? String(r.subCategory ?? r.sub_category) : null,
      ),
    });
  }

  const modelIds = [
    ...new Set(
      [...skuByCode.values()]
        .map((s) => s.modelId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const allowedByModelId = new Map<string, unknown>();
  if (modelIds.length > 0) {
    const { data: models, error: modelErr } = await supabase
      .from('product_models')
      .select('id, allowed_options')
      .in('id', modelIds);
    if (modelErr) return c.json({ error: 'load_failed', reason: modelErr.message }, 500);
    if (!models) return c.json({ error: 'load_failed', reason: 'product_models read returned no rows' }, 500);
    for (const m of models as Array<Record<string, unknown>>) {
      if (m.id == null) continue;
      allowedByModelId.set(String(m.id), m.allowedOptions ?? m.allowed_options ?? null);
    }
  }

  const productIds = [...skuByCode.values()].map((sku) => sku.productId).filter((productId): productId is string => productId !== null);
  const skuPhotos = await primaryPhotosFor(supabase, productIds, Number(activeCompanyId(c)));
  const photoThumbUrlOf = (productId: string | null): string | null => {
    if (!productId || !skuPhotos.ok) return null;
    const photo = skuPhotos.byProduct.get(productId);
    return photo ? photo.thumbUrl ?? photo.url : null;
  };

  const results: Record<string, { allowedOptions: unknown; category: string | null; photoThumbUrl?: string | null }> = {};
  for (const code of codes) {
    const sku = skuByCode.get(code);
    if (!sku) { results[code] = { allowedOptions: null, category: null }; continue; }
    const photoThumbUrl = photoThumbUrlOf(sku.productId);
    if (!sku.modelId) { results[code] = { allowedOptions: null, category: sku.category, photoThumbUrl }; continue; }
    results[code] = {
      allowedOptions: allowedByModelId.has(sku.modelId) ? allowedByModelId.get(sku.modelId) : null,
      category: sku.category,
      photoThumbUrl,
    };
  }
  return c.json({ results });
});

productModels.get('/:id', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  const { data: model, error } = await scopeToCompany(
    supabase
      .from('product_models')
      .select(COLS)
      .eq('id', id),
    c,
  )
    .maybeSingle();
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  if (!model) return c.json({ error: 'not_found' }, 404);

  const { data: skus } = await supabase
    .from('mfg_products')
    .select('id, code, name, size_code, size_label, status, base_price_sen, price1_sen, cost_price_sen, unit_m3_milli, pos_active, one_shot, source_doc_no')
    .eq('model_id', id)
    .order('code')
    .limit(200);

  /* #669 made the Cost column director-only on the screen this payload feeds and
     left the number on the wire; PRODUCT_FINANCE_KEYS is that ruling's payload
     half. base_price_sen stays — the same screen prints it to everyone as
     "Price 2".

     canViewScmProductCost, NOT canViewScmFinance: the screen this feeds
     (ProductModelDetail) gates its Cost column on canViewProductCost, which
     since #699 admits Purchasing. A director gate here deleted the key from
     under it, so the column rendered blank for the one function the owner's
     2026-07-17 ruling named. Screen and wire ask ONE question now. */
  const skuRows = (skus ?? []) as Array<Record<string, unknown>>;
  if (!canViewScmProductCost(c)) {
    for (const s of skuRows) {
      for (const k of PRODUCT_FINANCE_KEYS) delete s[k];
    }
  }

  return c.json({ model, skus: skuRows });
});

productModels.post('/', async (c) => {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = CreateBody.safeParse(raw);
  if (!parsed.success) return c.json({ error: 'invalid_request', issues: parsed.error.issues }, 400);

  if (!(await knownCategory(c, parsed.data.category))) return c.json({ error: 'invalid_category' }, 400);

  const supabase = c.get('supabase');
  const insert = {
    company_id:      activeCompanyId(c),
    branding:        parsed.data.branding ?? null,
    model_code:      parsed.data.modelCode,
    name:            parsed.data.name,
    category:        parsed.data.category,
    description:     parsed.data.description ?? null,
    photo_url:       parsed.data.photoUrl ?? null,
    allowed_options: parsed.data.allowedOptions ?? {},
    active:          parsed.data.active ?? true,
  };
  const { data, error } = await supabase
    .from('product_models')
    .insert(insert)
    .select(COLS)
    .maybeSingle();
  if (error) {
    if (error.code === '23505') {
      return c.json({ error: 'duplicate_code', reason: error.message }, 409);
    }
    return c.json({ error: 'insert_failed', reason: error.message }, 500);
  }
  return c.json({ model: data }, 201);
});

export const patchProductModelHandler = async (c: Context<{ Bindings: Env; Variables: Variables }>) => {
  const id = c.req.param('id');
  let raw: unknown;
  try { raw = await c.req.json(); } catch { return c.json({ error: 'invalid_json' }, 400); }
  const parsed = PatchBody.safeParse(raw);
  if (!parsed.success) return c.json({ error: 'invalid_request', issues: parsed.error.issues }, 400);

  const u: Record<string, unknown> = {};
  if (parsed.data.branding !== undefined)       u.branding        = parsed.data.branding;
  if (parsed.data.modelCode !== undefined)      u.model_code      = parsed.data.modelCode;
  if (parsed.data.name !== undefined)           u.name            = parsed.data.name;
  if (parsed.data.description !== undefined)    u.description     = parsed.data.description;
  if (parsed.data.photoUrl !== undefined)       u.photo_url       = parsed.data.photoUrl;
  if (parsed.data.allowedOptions !== undefined) u.allowed_options = parsed.data.allowedOptions;
  if (parsed.data.active !== undefined)         u.active          = parsed.data.active;
  if (parsed.data.category !== undefined) {
    if (!(await knownCategory(c, parsed.data.category))) return c.json({ error: 'invalid_category' }, 400);
    u.category = parsed.data.category;
  }

  if (Object.keys(u).length === 0) {
    return c.json({ error: 'empty_patch' }, 400);
  }

  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: before } = await scopeToCompanyId(supabase
    .from('product_models')
    .select('allowed_options, category')
    .eq('id', id), co.companyId)
    .maybeSingle();
  const beforeCategory = (before as { category?: string } | null)?.category ?? null;
  if (u.category !== undefined && u.category === beforeCategory) delete u.category;
  if (u.category !== undefined && !categorySwapAllowed(beforeCategory, String(u.category), [String(u.category)])) {
    return c.json({
      error: 'category_change_not_allowed',
      reason: `"${String(u.category)}" is not a product category.`,
    }, 409);
  }
  if (Object.keys(u).length === 0) return c.json({ error: 'empty_patch' }, 400);
  const newCategory = u.category === undefined ? undefined : String(u.category);
  delete u.category;
  let data: Record<string, unknown> | null = null;
  if (Object.keys(u).length > 0) {
    const { data: updated, error } = await scopeToCompanyId(supabase
      .from('product_models')
      .update(u)
      .eq('id', id), co.companyId)
      .select(COLS)
      .maybeSingle();
    if (error) {
      if (error.code === '23505') {
        return c.json({ error: 'duplicate_code', reason: error.message }, 409);
      }
      return c.json({ error: 'update_failed', reason: error.message }, 500);
    }
    if (!updated) return c.json(NOT_THIS_COMPANY, 404);
    data = updated as Record<string, unknown>;
  }

  if (newCategory !== undefined) {
    const moved = await moveModelCategory(supabase, co.companyId, String(id), newCategory);
    if (!moved.ok) {
      if (moved.error === 'model_not_found') return c.json(NOT_THIS_COMPANY, 404);
      if (moved.error === 'target_category_taken') {
        return c.json({ error: moved.error, message: moved.reason }, 409);
      }
      return c.json({ error: moved.error, reason: moved.reason }, 500);
    }
    if (data) {
      data = { ...data, category: newCategory };
    } else {
      const { data: reread, error: rereadErr } = await scopeToCompanyId(supabase
        .from('product_models')
        .select(COLS)
        .eq('id', id), co.companyId)
        .maybeSingle();
      if (rereadErr) return c.json({ error: 'load_failed', reason: rereadErr.message }, 500);
      data = (reread as Record<string, unknown> | null) ?? { id, category: newCategory };
    }
  }
  if (!data) return c.json(NOT_THIS_COMPANY, 404);

  const cat = (data as { category?: string }).category;
  const aoSizes = (parsed.data.allowedOptions as { sizes?: unknown } | undefined)?.sizes;
  if ((cat === 'MATTRESS' || cat === 'BEDFRAME') && Array.isArray(aoSizes) && aoSizes.length > 0) {
    const allowedSet = new Set((aoSizes as unknown[]).map((s) => String(s).toUpperCase()));
    const { data: skus } = await scopeToCompanyId(supabase
      .from('mfg_products')
      .select('id, size_code, pos_active')
      .eq('model_id', id), co.companyId);
    const toOn:  string[] = [];
    const toOff: string[] = [];
    for (const s of (skus ?? []) as Array<{ id: string; size_code: string | null; pos_active: boolean | null }>) {
      const inAllowed = allowedSet.has((s.size_code ?? '').toUpperCase());
      if (inAllowed && s.pos_active === false) toOn.push(s.id);
      else if (!inAllowed && s.pos_active !== false) toOff.push(s.id);
    }
    if (toOn.length)  await supabase.from('mfg_products').update({ pos_active: true  }).in('id', toOn);
    if (toOff.length) await supabase.from('mfg_products').update({ pos_active: false }).in('id', toOff);
  }

  const autoCreatedSkus: string[] = [];
  if (cat === 'SOFA' && parsed.data.allowedOptions !== undefined) {
    const oldComps = new Set(
      Array.isArray((before?.allowed_options as { compartments?: unknown } | null)?.compartments)
        ? ((before!.allowed_options as { compartments: unknown[] }).compartments).map((x) => String(x))
        : [],
    );
    const newComps = Array.isArray((parsed.data.allowedOptions as { compartments?: unknown }).compartments)
      ? ((parsed.data.allowedOptions as { compartments: unknown[] }).compartments).map((x) => String(x))
      : [];
    const added = [...new Set(newComps)].filter((comp) => comp && !oldComps.has(comp));
    if (added.length > 0) {
      const modelCode  = String((data as { model_code?: string }).model_code ?? '');
      const codePrefix = modelCode.toUpperCase();
      const modelName  = String((data as { name?: string }).name ?? '').trim();
      const branding   = String((data as { branding?: string | null }).branding ?? '').trim();
      const namePrefix = (branding ? `${branding} ` : '').toUpperCase();
      const upperName  = (modelName || modelCode).toUpperCase();
      const admin = createClient(c.env.SUPABASE_URL, c.env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const wantCodes = added.map((comp) => `${codePrefix}-${comp}`);
      const { data: existing, error: existingErr } = await pgrestIn(admin
        .from('mfg_products')
        .select('code'), 'code', wantCodes)
        .eq('company_id', activeCompanyId(c));
      if (existingErr) {
        // eslint-disable-next-line no-console
        console.error('[product-models] existing derived-code read failed:', (existingErr as { message?: unknown }).message ?? existingErr);
      }
      const have = new Set((existing ?? []).map((r) => (r as { code: string }).code));
      const now = new Date().toISOString();
      const rows = added
        .filter((comp) => !have.has(`${codePrefix}-${comp}`))
        .map((comp) => {
          const rand = (typeof crypto !== 'undefined' && crypto.randomUUID)
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
          return {
            id:         `mfg-${rand.replace(/-/g, '').slice(0, 12)}`,
            code:       `${codePrefix}-${comp}`,
            name:       `${namePrefix}SOFA ${upperName} ${comp}`.trim(),
            category:   'SOFA',
            base_model: modelCode,
            model_id:   id,
            branding:   branding || null,
            status:     'ACTIVE',
            created_at: now,
            updated_at: now,
          };
        });
      if (rows.length > 0) {
        const { error: insErr } = await admin.from('mfg_products').insert(stampCompany(rows, c));
        if (!insErr || insErr.code === '23505') autoCreatedSkus.push(...rows.map((r) => r.code));
      }
    }
  }

  return c.json({ model: data, autoCreatedSkus });
};
productModels.patch('/:id', patchProductModelHandler);

const SIZE_INFO: Record<string, { label: string; dim: string; w: number; l: number }> = {
  K:  { label: '6FT',       dim: '183X190CM', w: 183, l: 190 },
  Q:  { label: '5FT',       dim: '152X190CM', w: 152, l: 190 },
  S:  { label: '3FT',       dim: '90X190CM',  w: 90,  l: 190 },
  SS: { label: '3.5FT',     dim: '107X190CM', w: 107, l: 190 },
  SK: { label: '200X200CM', dim: '',          w: 200, l: 200 },
  SP: { label: 'CUSTOM',    dim: '',          w: 0,   l: 0   },
};

function resolveSizeInfoServer(
  code: string,
  overrides?: Record<string, { label?: string; dimensions?: string } | undefined> | null,
): { label: string; dim: string; w: number; l: number } {
  const o = overrides?.[code];
  const base = SIZE_INFO[code];
  const label = o?.label?.trim() || base?.label || code;
  const dim   = o?.dimensions?.trim() || base?.dim || '';
  let w = base?.w ?? 0;
  let l = base?.l ?? 0;
  if (o?.dimensions) {
    const m = o.dimensions.trim().match(/^(\d+)\s*[xX×]\s*(\d+)/);
    if (m && m[1] && m[2]) {
      w = parseInt(m[1], 10);
      l = parseInt(m[2], 10);
    }
  }
  return { label, dim, w, l };
}

productModels.post('/:id/generate-skus', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  let body: { rows?: Array<{ code: string; name: string; size_code?: string | null; size_label?: string | null }>; codes?: string[] } = {};
  try {
    body = (await c.req.json().catch(() => ({}))) as typeof body;
  } catch { /* allow empty body */ }
  const explicitRows = Array.isArray(body.rows) && body.rows.length > 0 ? body.rows : null;
  const filterCodes = Array.isArray(body.codes) && body.codes.length > 0
    ? new Set(body.codes)
    : null;

  const { data: model, error: mErr } = await scopeToCompanyId(supabase
    .from('product_models')
    .select('id, branding, model_code, name, category, allowed_options')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (mErr) return c.json({ error: 'load_failed', reason: mErr.message }, 500);
  if (!model) return c.json(NOT_THIS_COMPANY, 404);

  let sizeOverrides: Record<string, { label?: string; dimensions?: string }> | null = null;
  try {
    const { data: cfgRow } = await supabase
      .from('maintenance_config_history')
      .select('config')
      .eq('scope', 'master')
      .lte('effective_from', todayMyt())
      .order('effective_from', { ascending: false })
      .limit(1)
      .maybeSingle();
    const blob = cfgRow?.config as { sizeLabels?: typeof sizeOverrides } | undefined;
    if (blob?.sizeLabels && typeof blob.sizeLabels === 'object') {
      sizeOverrides = blob.sizeLabels;
    }
  } catch {
    // Swallow — generator stays functional with static SIZE_INFO.
  }

  const opts = (model.allowed_options ?? {}) as Record<string, unknown>;
  const modelName = (model.name ?? '').trim();
  const sizesArr  = Array.isArray(opts.sizes)        ? (opts.sizes as string[])        : [];
  const compsArr  = Array.isArray(opts.compartments) ? (opts.compartments as string[]) : [];
  const mattressThickness = typeof opts.mattress_thickness_cm === 'number'
    ? opts.mattress_thickness_cm
    : null;

  type GenRow = { code: string; name: string; size_code: string | null; size_label: string | null };
  const wanted: GenRow[] = [];

  if (explicitRows) {
    for (const r of explicitRows) {
      if (!r?.code || !r?.name) continue;
      wanted.push({
        code:       String(r.code),
        name:       String(r.name),
        size_code:  r.size_code ?? null,
        size_label: r.size_label ?? null,
      });
    }
  } else if (model.category === 'SOFA') {
    if (compsArr.length === 0) {
      return c.json({ error: 'no_compartments', reason: 'Allowed Options → Compartments is empty. Toggle at least one before generating.' }, 400);
    }
    const branding = (model.branding ?? '').trim();
    const prefix   = branding ? `${branding} ` : '';
    for (const comp of compsArr) {
      wanted.push({
        code:       `${model.model_code}-${comp}`,
        name:       `${prefix}SOFA ${modelName} ${comp}`.trim(),
        size_code:  null,
        size_label: null,
      });
    }
  } else if (model.category === 'BEDFRAME') {
    if (sizesArr.length === 0) {
      return c.json({ error: 'no_sizes', reason: 'Allowed Options → Sizes is empty. Toggle at least one before generating.' }, 400);
    }
    const branding  = (model.branding ?? '').trim();
    const prefix    = branding ? `${branding} ` : '';
    const modelName = (model.name ?? '').trim();
    const namePrefix = modelName ? `${prefix}${modelName} ` : prefix;
    for (const sz of sizesArr) {
      const info  = resolveSizeInfoServer(sz, sizeOverrides);
      const label = info.label;
      const dim   = info.dim;
      const namePart = dim ? `${namePrefix}BEDFRAME (${label}) (${dim})` : `${namePrefix}BEDFRAME (${label})`;
      wanted.push({
        code:       `${model.model_code}-(${sz})`,
        name:       namePart.trim(),
        size_code:  sz,
        size_label: label,
      });
    }
  } else if (model.category === 'MATTRESS') {
    if (sizesArr.length === 0) {
      return c.json({ error: 'no_sizes', reason: 'Allowed Options → Sizes is empty. Toggle at least one before generating.' }, 400);
    }
    const branding = (model.branding ?? '').trim();
    const prefix   = branding ? `${branding} ` : '';
    for (const sz of sizesArr) {
      const info  = resolveSizeInfoServer(sz, sizeOverrides);
      const label = info.label;
      let dimPart: string;
      if (info.w && info.l && mattressThickness != null) {
        dimPart = `${info.w}x${info.l}x${mattressThickness}CM`;
      } else if (info.dim) {
        dimPart = info.dim.toLowerCase();
      } else {
        dimPart = label;
      }
      wanted.push({
        code:       `${branding ? branding + ' ' : ''}${model.model_code} MATT (${sz})`,
        name:       `${prefix}${modelName} MATTRESS (${dimPart})`.trim(),
        size_code:  sz,
        size_label: label,
      });
    }
  } else if (model.category === 'ACCESSORY' || model.category === 'SERVICE') {
    const branding = (model.branding ?? '').trim();
    const prefix   = branding ? `${branding} ` : '';
    wanted.push({
      code:       model.model_code,
      name:       (modelName ? `${prefix}${modelName}` : `${prefix}${model.model_code}`).trim(),
      size_code:  null,
      size_label: null,
    });
  } else {
    return c.json({ error: 'unsupported_category', reason: `Auto-generate not supported for ${model.category}.` }, 400);
  }

  for (const w of wanted) {
    w.code = w.code.toUpperCase();
    w.name = w.name.toUpperCase();
    if (w.size_label) w.size_label = w.size_label.toUpperCase();
  }

  const filterCodesUpper = filterCodes
    ? new Set(Array.from(filterCodes).map((c) => c.toUpperCase()))
    : null;
  const wantedFiltered = filterCodesUpper
    ? wanted.filter((w) => filterCodesUpper.has(w.code))
    : wanted;

  const codes = wantedFiltered.map((w) => w.code);
  const { data: existing } = codes.length
    ? await pgrestIn(supabase.from('mfg_products').select('code'), 'code', codes).eq('company_id', activeCompanyId(c))
    : { data: [] as Array<{ code: string }> };
  const existingSet = new Set((existing ?? []).map((r) => r.code as string));

  const toInsert = wantedFiltered.filter((w) => !existingSet.has(w.code));
  if (toInsert.length === 0) {
    return c.json({
      generated: 0,
      skipped: wantedFiltered.length,
      codes: wantedFiltered.map((w) => w.code),
      reason: 'All variant codes already exist — nothing new to insert.',
    });
  }

  const now = new Date().toISOString();
  const rows = toInsert.map((w) => {
    const rand = (typeof crypto !== 'undefined' && crypto.randomUUID)
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return {
      id:         `mfg-${rand.replace(/-/g, '').slice(0, 12)}`,
      code:       w.code,
      name:       w.name,
      category:   model.category,
      base_model: model.model_code,
      size_code:  w.size_code,
      size_label: w.size_label,
      branding:   model.branding ?? null,
      model_id:   model.id,
      status:     'ACTIVE',
      created_at: now,
      updated_at: now,
    };
  });

  const { error: insErr } = await supabase
    .from('mfg_products')
    .insert(stampCompany(rows, c));
  if (insErr) {
    return c.json({ error: 'insert_failed', reason: insErr.message }, 500);
  }

  return c.json({
    generated: rows.length,
    skipped: existingSet.size,
    codes: wantedFiltered.map((w) => w.code),
  });
});

productModels.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: exists } = await scopeToCompanyId(supabase.from('product_models').select('id').eq('id', id), co.companyId).maybeSingle();
  if (!exists) return c.json(NOT_THIS_COMPANY, 404);
  const used = await findModelUsage(supabase, id);
  if (!used.ok) return c.json(usageCheckFailedBody('model', used.reason), 409);
  if (used.usage) {
    return c.json({
      error: 'model_in_use',
      reason: `SKU “${used.usage.code}” under this model is used in ${used.usage.where}` +
        `${used.usage.doc ? ` (${used.usage.doc})` : ''} — it can’t be deleted.`,
    }, 409);
  }
  const { error } = await scopeToCompanyId(supabase.from('product_models').delete().eq('id', id), co.companyId);
  if (error) return c.json({ error: 'delete_failed', reason: error.message }, 500);
  return c.json({ ok: true });
});

const PHOTO_MAX_BYTES = 2 * 1024 * 1024;

const photoExtFromMime = (mime: string): string | null => {
  const m = mime.toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg') return 'jpg';
  if (m === 'image/png')                       return 'png';
  if (m === 'image/webp')                      return 'webp';
  return null;
};

productModels.post('/:id/photo', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  if (!c.env.SO_ITEM_PHOTOS) {
    return c.json({ error: 'photo_bucket_not_configured' }, 500);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  // Cheap existence check before consuming the upload body. Scoped so a blind
  // model id from another company is not found (no R2 object is written for it).
  const { data: model, error: mErr } = await scopeToCompanyId(supabase
    .from('product_models')
    .select('id, photo_url')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (mErr) return c.json({ error: 'load_failed', reason: mErr.message }, 500);
  if (!model) return c.json(NOT_THIS_COMPANY, 404);

  let form: Record<string, unknown>;
  try {
    form = await c.req.parseBody();
  } catch (e) {
    return c.json({ error: 'invalid_multipart', reason: e instanceof Error ? e.message : String(e) }, 400);
  }
  const file = form.file as File | undefined;
  if (!file || typeof file === 'string') {
    return c.json({ error: 'file_field_required' }, 400);
  }

  const ext = file.type ? photoExtFromMime(file.type) : null;
  if (!ext) {
    return c.json({ error: 'unsupported_type', expected: 'image/jpeg | image/png | image/webp', got: file.type }, 400);
  }
  if (file.size > PHOTO_MAX_BYTES) {
    return c.json({ error: 'file_too_large', maxBytes: PHOTO_MAX_BYTES, got: file.size }, 400);
  }

  const u = c.get('user');
  if (!u?.id) return c.json({ error: 'auth_required' }, 401);

  const photoId = crypto.randomUUID();
  const photoKey = `product-models/${id}/${photoId}.${ext}`;

  try {
    await c.env.SO_ITEM_PHOTOS.put(photoKey, file.stream(), {
      httpMetadata: { contentType: file.type },
      customMetadata: { modelId: id, uploadedBy: u.id },
    });
  } catch (e) {
    return c.json({ error: 'r2_put_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
  }

  const photoUrl = `/product-models/${id}/photo/${encodeURIComponent(photoKey)}`;

  const prev = (model as { photo_url: string | null }).photo_url;
  if (prev) {
    const prevKey = extractPhotoKey(prev, id);
    if (prevKey && prevKey !== photoKey) {
      await c.env.SO_ITEM_PHOTOS.delete(prevKey).catch(() => {});
    }
  }

  const { error: updErr } = await scopeToCompanyId(supabase
    .from('product_models')
    .update({ photo_url: photoUrl })
    .eq('id', id), co.companyId);
  if (updErr) {
    await c.env.SO_ITEM_PHOTOS.delete(photoKey).catch(() => {});
    return c.json({ error: 'db_update_failed', reason: updErr.message }, 500);
  }

  return c.json({ photoUrl, photoKey }, 201);
});

productModels.delete('/:id/photo', async (c) => {
  const id = c.req.param('id');
  const supabase = c.get('supabase');

  if (!c.env.SO_ITEM_PHOTOS) {
    return c.json({ error: 'photo_bucket_not_configured' }, 500);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: model, error: mErr } = await scopeToCompanyId(supabase
    .from('product_models')
    .select('id, photo_url')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (mErr) return c.json({ error: 'load_failed', reason: mErr.message }, 500);
  if (!model) return c.json(NOT_THIS_COMPANY, 404);

  const m = model as { id: string; photo_url: string | null };
  if (m.photo_url) {
    const key = extractPhotoKey(m.photo_url, id);
    if (key) await c.env.SO_ITEM_PHOTOS.delete(key).catch(() => {});
  }

  const { error: updErr } = await scopeToCompanyId(supabase
    .from('product_models')
    .update({ photo_url: null })
    .eq('id', id), co.companyId);
  if (updErr) return c.json({ error: 'db_update_failed', reason: updErr.message }, 500);

  return c.json({ ok: true });
});

/** Extract the raw R2 key from a stored photo_url. Only returns a key if
 *  it lives under this Model's prefix — guards the DELETE/upload-replace
 *  paths against an attacker-supplied photo_url pointing at an unrelated
 *  object. */
function extractPhotoKey(photoUrl: string, modelId: string): string | null {
  const prefix = `/product-models/${modelId}/photo/`;
  const idx = photoUrl.indexOf(prefix);
  if (idx === -1) return null;
  const encoded = photoUrl.slice(idx + prefix.length);
  let decoded: string;
  try { decoded = decodeURIComponent(encoded); } catch { return null; }
  if (!decoded.startsWith(`product-models/${modelId}/`)) return null;
  return decoded;
}

type PhotoCols = {
  id: string;
  r2_key: string;
  thumb_key: string | null;
  sort_order: number;
  is_primary: boolean;
  mime_type: string | null;
  size_bytes: number | null;
};

function photoToWire(modelId: string, p: PhotoCols) {
  return {
    id: p.id,
    key: p.r2_key,
    url: `/api/scm/product-models/${modelId}/photo-gallery/${encodeURIComponent(p.r2_key)}`,
    thumbUrl: p.thumb_key
      ? `/api/scm/product-models/${modelId}/photo-gallery/${encodeURIComponent(p.thumb_key)}`
      : null,
    is_primary: p.is_primary,
    order: p.sort_order,
  };
}

const GALLERY_MAX_BYTES = 5 * 1024 * 1024;
const GALLERY_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

productModels.get('/:id/photos', async (c) => {
  const supabase = c.get('supabase');
  const id = c.req.param('id');
  const { data, error } = await scopeToCompany(
    supabase
      .from('product_model_photos')
      .select('id, r2_key, thumb_key, sort_order, is_primary, mime_type, size_bytes')
      .eq('model_id', id),
    c,
  )
    .order('is_primary', { ascending: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });
  if (error) return c.json({ error: 'load_failed', reason: error.message }, 500);
  const photos = (data ?? []).map((row) => photoToWire(id, row as PhotoCols));
  return c.json({ photos });
});

productModels.post('/:id/photos', async (c) => {
  if (!canWriteScmConfig(c)) {
    return c.json({ error: 'forbidden' }, 403);
  }
  if (!c.env.SO_ITEM_PHOTOS) {
    return c.json({ error: 'photo_bucket_not_configured' }, 500);
  }
  const supabase = c.get('supabase');
  const id = c.req.param('id');

  let body: Record<string, unknown>;
  try {
    body = await c.req.parseBody();
  } catch {
    return c.json({ error: 'invalid_multipart' }, 400);
  }
  const file = body.file as File | undefined;
  if (!file || typeof file === 'string') {
    return c.json({ error: 'file_missing', expected: 'multipart field "file"' }, 400);
  }
  if (!GALLERY_MIME.has(file.type)) {
    return c.json(
      { error: 'unsupported_type', got: file.type, allowed: Array.from(GALLERY_MIME) },
      400,
    );
  }
  if (file.size > GALLERY_MAX_BYTES) {
    return c.json({ error: 'too_large', max_bytes: GALLERY_MAX_BYTES }, 413);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const { data: model } = await scopeToCompanyId(supabase
    .from('product_models')
    .select('id')
    .eq('id', id), co.companyId)
    .maybeSingle();
  if (!model) return c.json(NOT_THIS_COMPANY, 404);

  const ext = file.type === 'image/png' ? 'png'
            : file.type === 'image/webp' ? 'webp'
            : 'jpg';
  const r2Key = `product-model-photos/${id}/${crypto.randomUUID()}.${ext}`;
  const buf = await file.arrayBuffer();
  await c.env.SO_ITEM_PHOTOS.put(r2Key, buf, {
    httpMetadata: { contentType: file.type },
  });

  const thumbKey = await putOptionalThumb(c.env.SO_ITEM_PHOTOS, body.thumb, r2Key);

  const { count } = await supabase
    .from('product_model_photos')
    .select('id', { count: 'exact', head: true })
    .eq('model_id', id);
  const isFirst = (count ?? 0) === 0;

  const { data: maxRow } = await supabase
    .from('product_model_photos')
    .select('sort_order')
    .eq('model_id', id)
    .order('sort_order', { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextOrder =
    ((maxRow as { sort_order: number } | null)?.sort_order ?? -1) + 1;

  const insertRow = {
    company_id: activeCompanyId(c),
    model_id: id,
    r2_key: r2Key,
    thumb_key: thumbKey,
    sort_order: nextOrder,
    is_primary: isFirst,
    mime_type: file.type,
    size_bytes: file.size,
  };
  const { data, error } = await supabase
    .from('product_model_photos')
    .insert(insertRow)
    .select('id, r2_key, thumb_key, sort_order, is_primary, mime_type, size_bytes')
    .single();
  if (error) {
    await c.env.SO_ITEM_PHOTOS.delete(r2Key).catch(() => {});
    await deleteThumbFor(c.env.SO_ITEM_PHOTOS, r2Key);
    return c.json({ error: 'db_insert_failed', reason: error.message }, 500);
  }
  return c.json({ photo: photoToWire(id, data as PhotoCols) });
});

productModels.delete('/:id/photos/:photoId', async (c) => {
  if (!canWriteScmConfig(c)) {
    return c.json({ error: 'forbidden' }, 403);
  }
  const supabase = c.get('supabase');
  const id = c.req.param('id');
  const photoId = c.req.param('photoId');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: row } = await scopeToCompanyId(supabase
    .from('product_model_photos')
    .select('id, r2_key, is_primary')
    .eq('model_id', id)
    .eq('id', photoId), co.companyId)
    .maybeSingle();
  if (!row) return c.json(NOT_THIS_COMPANY, 404);
  const target = row as { id: string; r2_key: string; is_primary: boolean };

  const { error: delErr } = await scopeToCompanyId(supabase
    .from('product_model_photos')
    .delete()
    .eq('id', photoId), co.companyId);
  if (delErr) return c.json({ error: 'db_delete_failed', reason: delErr.message }, 500);

  if (c.env.SO_ITEM_PHOTOS) {
    await c.env.SO_ITEM_PHOTOS.delete(target.r2_key).catch(() => {});
    await deleteThumbFor(c.env.SO_ITEM_PHOTOS, target.r2_key);
  }

  if (target.is_primary) {
    const { data: next } = await scopeToCompanyId(supabase
      .from('product_model_photos')
      .select('id')
      .eq('model_id', id), co.companyId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (next) {
      await scopeToCompanyId(supabase
        .from('product_model_photos')
        .update({ is_primary: true })
        .eq('id', (next as { id: string }).id), co.companyId);
    }
  }

  return c.json({ ok: true });
});

productModels.patch('/:id/photos/:photoId', async (c) => {
  if (!canWriteScmConfig(c)) {
    return c.json({ error: 'forbidden' }, 403);
  }
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; }
  catch { return c.json({ error: 'invalid_json' }, 400); }
  const supabase = c.get('supabase');
  const id = c.req.param('id');
  const photoId = c.req.param('photoId');
  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);

  const { data: row } = await scopeToCompanyId(supabase
    .from('product_model_photos')
    .select('id, is_primary, sort_order')
    .eq('model_id', id)
    .eq('id', photoId), co.companyId)
    .maybeSingle();
  if (!row) return c.json(NOT_THIS_COMPANY, 404);
  const target = row as { id: string; is_primary: boolean; sort_order: number };

  if (body.is_primary === true) {
    await scopeToCompanyId(supabase
      .from('product_model_photos')
      .update({ is_primary: false })
      .eq('model_id', id)
      .eq('is_primary', true), co.companyId);
    const { error } = await scopeToCompanyId(supabase
      .from('product_model_photos')
      .update({ is_primary: true })
      .eq('id', photoId), co.companyId);
    if (error) return c.json({ error: 'patch_failed', reason: error.message }, 500);
  }

  if (body.order !== undefined) {
    const n = Number(body.order);
    if (!Number.isInteger(n) || n < 0) {
      return c.json({ error: 'order_invalid', expected: 'non-negative integer' }, 400);
    }
    const { error } = await scopeToCompanyId(supabase
      .from('product_model_photos')
      .update({ sort_order: n })
      .eq('id', photoId), co.companyId);
    if (error) return c.json({ error: 'patch_failed', reason: error.message }, 500);
  }

  return c.json({ ok: true });
});
