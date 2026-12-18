import { Hono } from 'hono';
import type { Env, Variables } from '../env';
import { activeCompanyId } from '../lib/companyScope';
import { hasHouzsPerm } from '../lib/houzs-perms';
import { extFromMime, MAX_PHOTO_BYTES } from './purchase-order-item-photos';
import { baseKeyOf, putOptionalThumb } from '../../services/photoThumbs';

export const renovationLinePhotos = new Hono<{ Bindings: Env; Variables: Variables }>();

const QUOTE_PERMISSION = 'scm.renovation.quote';

export const renoLinePhotoKey = (companyId: number, photoId: string, ext: string): string => `reno-lines/${companyId}/${photoId}.${ext}`;

renovationLinePhotos.post('/', async (c) => {
  if (!hasHouzsPerm(c, QUOTE_PERMISSION)) return c.json({ error: 'forbidden', message: `You need the "${QUOTE_PERMISSION}" permission for this.` }, 403);
  const companyId = activeCompanyId(c);
  if (companyId === undefined) return c.json({ error: 'company_required' }, 409);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- Env types the binding as present, a wrangler config without it delivers undefined
  if (!c.env.SO_ITEM_PHOTOS) return c.json({ error: 'photo_bucket_not_configured' }, 500);

  let form: Record<string, unknown>;
  try {
    form = await c.req.parseBody();
  } catch (e) {
    return c.json({ error: 'invalid_multipart', reason: e instanceof Error ? e.message : String(e) }, 400);
  }
  const file = form.file as File | undefined;
  if (!file || typeof file === 'string') return c.json({ error: 'file_field_required' }, 400);
  if (!file.type || !file.type.toLowerCase().startsWith('image/')) return c.json({ error: 'invalid_mime', got: file.type || '(none)' }, 400);
  if (file.size > MAX_PHOTO_BYTES) return c.json({ error: 'file_too_large', maxBytes: MAX_PHOTO_BYTES, got: file.size }, 400);

  const photoKey = renoLinePhotoKey(companyId, crypto.randomUUID(), extFromMime(file.type) || 'bin');
  try {
    await c.env.SO_ITEM_PHOTOS.put(photoKey, file.stream(), {
      httpMetadata: { contentType: file.type },
      customMetadata: { uploadedBy: c.get('user').id },
    });
  } catch (e) {
    return c.json({ error: 'r2_put_failed', reason: e instanceof Error ? e.message : String(e) }, 500);
  }
  await putOptionalThumb(c.env.SO_ITEM_PHOTOS, form.thumb, photoKey, { uploadedBy: c.get('user').id });
  return c.json({ photoKey }, 201);
});

renovationLinePhotos.get('/:photoKey', async (c) => {
  const companyId = activeCompanyId(c);
  const photoKey = decodeURIComponent(c.req.param('photoKey'));
  if (companyId === undefined || !baseKeyOf(photoKey).startsWith(`reno-lines/${companyId}/`)) return c.json({ error: 'photo_not_found' }, 404);
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- same runtime-absent-binding guard as the upload route
  if (!c.env.SO_ITEM_PHOTOS) return c.json({ error: 'photo_bucket_not_configured' }, 500);
  const object = await c.env.SO_ITEM_PHOTOS.get(photoKey);
  if (!object) return c.json({ error: 'photo_not_found_in_r2' }, 404);
  return new Response(object.body, {
    headers: {
      'content-type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'cache-control': 'private, max-age=31536000, immutable',
    },
  });
});
