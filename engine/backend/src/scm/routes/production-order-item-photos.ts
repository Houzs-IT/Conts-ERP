import { Hono, type Context } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { requireActiveCompanyId, scopeToCompany, scopeToCompanyId } from '../lib/companyScope';
import { deleteThumbFor, putOptionalThumb } from '../../services/photoThumbs';

export const productionOrderItemPhotos = new Hono<{ Bindings: Env; Variables: Variables }>();
productionOrderItemPhotos.use('*', supabaseAuth);

type Ctx = Context<{ Bindings: Env; Variables: Variables }>;

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

export const PO_PHOTO_KEY_PREFIX = 'pro-items/';

export const isPoOwnedPhotoKey = (key: string): boolean => key.startsWith(PO_PHOTO_KEY_PREFIX);

export const proItemPhotoKey = (poId: string, itemId: string, photoId: string, ext: string): string =>
  `${PO_PHOTO_KEY_PREFIX}${poId}/${itemId}/${photoId}.${ext}`;

const extFromMime = (mime: string): string => {
  const m = mime.toLowerCase();
  if (m === 'image/jpeg' || m === 'image/jpg') return 'jpg';
  if (m === 'image/png')                       return 'png';
  if (m === 'image/webp')                      return 'webp';
  if (m === 'image/gif')                       return 'gif';
  if (m === 'image/heic')                      return 'heic';
  if (m === 'image/heif')                      return 'heif';
  if (m === 'image/avif')                      return 'avif';
  if (m.startsWith('image/'))                  return 'bin';
  return '';
};

type PoRow = { id: string; po_number: string; status: string };
type PoItemRow = { id: string; production_order_id: string; item_code: string; photo_urls: string[] | null };

async function loadOwned(c: Ctx, poId: string, itemId: string): Promise<
  { ok: true; po: PoRow; item: PoItemRow } | { ok: false; res: Response }
> {
  const sb = c.get('supabase');
  const { data: po, error: poErr } = await scopeToCompany(sb
    .from('production_orders')
    .select('id, po_number, status')
    .eq('id', poId), c)
    .maybeSingle();
  if (poErr) return { ok: false, res: c.json({ error: 'po_lookup_failed', reason: poErr.message }, 500) };
  if (!po) return { ok: false, res: c.json({ error: 'po_not_found' }, 404) };

  const { data: item, error: itemErr } = await sb
    .from('production_order_items')
    .select('id, production_order_id, item_code, photo_urls')
    .eq('id', itemId)
    .maybeSingle();
  if (itemErr) return { ok: false, res: c.json({ error: 'item_lookup_failed', reason: itemErr.message }, 500) };
  if (!item) return { ok: false, res: c.json({ error: 'item_not_found' }, 404) };
  const i = item as PoItemRow;
  if (i.production_order_id !== poId) {
    return { ok: false, res: c.json({ error: 'item_doc_mismatch' }, 400) };
  }
  return { ok: true, po: po as PoRow, item: i };
}

productionOrderItemPhotos.post('/:id/items/:itemId/photos', async (c) => {
  const poId = c.req.param('id') ?? '';
  const itemId = c.req.param('itemId') ?? '';
  const user = c.get('user');

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Env TYPES the binding as always present, but a wrangler config without it delivers undefined at runtime; the SO upload route carries the same guard
  if (!c.env.SO_ITEM_PHOTOS) {
    return c.json({ error: 'photo_bucket_not_configured' }, 500);
  }

  const owned = await loadOwned(c, poId, itemId);
  if (!owned.ok) return owned.res;
  if (owned.po.status === 'CANCELLED') {
    return c.json({ error: 'po_cancelled' }, 409);
  }

  let form: Record<string, unknown>;
  try {
    form = await c.req.parseBody();
  } catch (e) {
    return c.json({ error: 'invalid_multipart', reason: e instanceof Error ? e.message : String(e) }, 400);
  }
  const file = form.file as File | undefined;
  if (!file || typeof file === 'string') return c.json({ error: 'file_field_required' }, 400);
  if (!file.type || !file.type.toLowerCase().startsWith('image/')) {
    return c.json({ error: 'invalid_mime', got: file.type || '(none)' }, 400);
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return c.json({ error: 'file_too_large', maxBytes: MAX_PHOTO_BYTES, got: file.size }, 400);
  }

  const photoId = crypto.randomUUID();
  const photoKey = proItemPhotoKey(poId, itemId, photoId, extFromMime(file.type) || 'bin');

  try {
    await c.env.SO_ITEM_PHOTOS.put(photoKey, file.stream(), {
      httpMetadata: { contentType: file.type },
      customMetadata: {
        poNumber: owned.po.po_number,
        itemId,
        itemCode: owned.item.item_code,
        uploadedBy: user.id,
      },
    });
  } catch (e) {
    return c.json({ error: 'r2_put_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
  }

  await putOptionalThumb(c.env.SO_ITEM_PHOTOS, form.thumb, photoKey, {
    poNumber: owned.po.po_number,
    itemId,
    uploadedBy: user.id,
  });

  const co = requireActiveCompanyId(c);
  if (!co.ok) {
    await c.env.SO_ITEM_PHOTOS.delete(photoKey).catch((e: unknown) =>
      console.error('[po-item-photos] R2 cleanup failed (orphan blob left)', { photoKey, error: e }));
    await deleteThumbFor(c.env.SO_ITEM_PHOTOS, photoKey);
    return c.json(co.refusal, 409);
  }
  const nextKeys = [...(owned.item.photo_urls ?? []), photoKey];
  const sb = c.get('supabase');
  const { error: updErr } = await scopeToCompanyId(sb
    .from('production_order_items')
    .update({ photo_urls: nextKeys })
    .eq('id', itemId)
    .eq('production_order_id', poId), co.companyId);
  if (updErr) {
    await c.env.SO_ITEM_PHOTOS.delete(photoKey).catch((e: unknown) =>
      console.error('[po-item-photos] R2 cleanup failed (orphan blob left)', { photoKey, error: e }));
    await deleteThumbFor(c.env.SO_ITEM_PHOTOS, photoKey);
    return c.json({ error: 'db_update_failed', reason: updErr.message }, 500);
  }

  return c.json({ photoKey, photoUrls: nextKeys }, 201);
});

productionOrderItemPhotos.delete('/:id/items/:itemId/photos/:photoKey', async (c) => {
  const poId = c.req.param('id') ?? '';
  const itemId = c.req.param('itemId') ?? '';
  const photoKey = decodeURIComponent(c.req.param('photoKey') ?? '');

  const owned = await loadOwned(c, poId, itemId);
  if (!owned.ok) return owned.res;
  if (!(owned.item.photo_urls ?? []).includes(photoKey)) {
    return c.json({ error: 'photo_not_in_item' }, 404);
  }
  /* The ownership split. A carried SO key is the SAME R2 object the SO line
     lists — deleting it here would blank the Sales Order's own photo. Refuse
     with the reason named; the SO detail is where that photo is managed. */
  if (!isPoOwnedPhotoKey(photoKey)) {
    return c.json({ error: 'carried_photo_readonly', manageOn: 'sales_order' }, 403);
  }

  const co = requireActiveCompanyId(c);
  if (!co.ok) return c.json(co.refusal, 409);
  const nextKeys = (owned.item.photo_urls ?? []).filter((k) => k !== photoKey);
  const sb = c.get('supabase');
  const { error: updErr } = await scopeToCompanyId(sb
    .from('production_order_items')
    .update({ photo_urls: nextKeys })
    .eq('id', itemId)
    .eq('production_order_id', poId), co.companyId);
  if (updErr) return c.json({ error: 'db_update_failed', reason: updErr.message }, 500);

  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- same runtime-absent-binding guard as the upload route
  if (c.env.SO_ITEM_PHOTOS) {
    await c.env.SO_ITEM_PHOTOS.delete(photoKey).catch((e: unknown) =>
      console.error('[po-item-photos] R2 cleanup failed (orphan blob left)', { photoKey, error: e }));
    await deleteThumbFor(c.env.SO_ITEM_PHOTOS, photoKey);
  }

  return c.json({ photoUrls: nextKeys });
});
