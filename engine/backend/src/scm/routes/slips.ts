import { Hono } from 'hono';
import type { User } from '@supabase/supabase-js';
import { supabaseAuth } from '../middleware/auth';
import { activeCompanyId, scopeToCompany } from '../lib/companyScope';
import type { Env, Variables } from '../env';
import { slipBindings, expiresInOneHour, hashesMatch, isExpired } from '../lib/slip';
import { buildSlipKey, r2Head, type SlipMime } from '../lib/r2';

export const slips = new Hono<{ Bindings: Env; Variables: Variables }>();
slips.use('*', supabaseAuth);

const ALLOWED_MIMES: ReadonlySet<SlipMime> = new Set<SlipMime>([
  'image/jpeg', 'image/png', 'image/webp', 'application/pdf',
]);
const MAX_SLIP_SIZE_BYTES = 5 * 1024 * 1024;

slips.post('/init', async (c) => {
  let body: Record<string, unknown>;
  try { body = (await c.req.json()) as Record<string, unknown>; }
  catch { return c.json({ error: 'invalid_json' }, 400); }

  const contentType = (body.contentType ?? body.content_type) as string | undefined;
  const fileSize = Number(body.fileSize ?? body.file_size ?? NaN);
  const contentHash = (body.contentHash ?? body.content_hash) as string | undefined;

  if (!contentType || !ALLOWED_MIMES.has(contentType as SlipMime)) {
    return c.json({ error: 'invalid_request', reason: 'unsupported content_type' }, 400);
  }
  if (!Number.isFinite(fileSize) || fileSize <= 0 || fileSize > MAX_SLIP_SIZE_BYTES) {
    return c.json({ error: 'invalid_request', reason: 'invalid file_size' }, 400);
  }
  if (!contentHash || typeof contentHash !== 'string') {
    return c.json({ error: 'invalid_request', reason: 'missing content_hash' }, 400);
  }

  const sb = c.get('supabase');
  const staffId = (c.get('user') as User).id;
  try { slipBindings(c.env); }
  catch (e) { return c.json({ error: 'r2_not_configured', reason: (e as Error).message }, 500); }

  let roomQ = sb
    .from('showrooms')
    .select('id')
    .eq('active', true)
    .order('sort_order', { ascending: true })
    .limit(1);
  roomQ = scopeToCompany(roomQ, c);
  const { data: defaultRoom, error: roomErr } = await roomQ.maybeSingle();
  if (roomErr) return c.json({ error: 'showroom_lookup_failed', reason: roomErr.message }, 500);
  const showroomId = (defaultRoom as { id?: string } | null)?.id ?? null;

  const sessionId = crypto.randomUUID();
  const r2Key = buildSlipKey(sessionId, contentType as SlipMime);
  const expiresAt = expiresInOneHour();

  const { error: insertErr } = await sb.from('pending_slip_uploads').insert({
    company_id: activeCompanyId(c),
    id: sessionId,
    upload_session_id: sessionId,
    staff_id: staffId,
    showroom_id: showroomId,
    r2_key: r2Key,
    content_type: contentType,
    content_hash: contentHash,
    content_size: Math.round(fileSize),
    status: 'pending',
    expires_at: expiresAt,
  });
  if (insertErr) return c.json({ error: 'db_insert_failed', reason: insertErr.message }, 500);

  return c.json({ uploadSessionId: sessionId, r2Key });
});

/* Worker-proxy upload — raw binary body (like the branding-logo POST), written
   straight through the SLIPS binding. Replaces the browser presigned PUT.
   Validations mirror /init and are now STRICT on content: the Worker holds the
   bytes, so size AND sha-256 hash are asserted against the session row (the
   presign flow could only check size after the fact). */
slips.post('/:session/upload', async (c) => {
  const sessionId = c.req.param('session');
  const sb = c.get('supabase');
  let bindings;
  try { bindings = slipBindings(c.env); }
  catch (e) { return c.json({ error: 'r2_not_configured', reason: (e as Error).message }, 500); }

  // The session id is an unguessable random uuid, but that is obscurity, not an
  // authorization boundary — it travels to the client and rides in SO-create
  // bodies. The client is service-role, so this ACTIVE-company filter (matching
  // /init's stamp) is the real one. All three legs of uploadSlipFull send the
  // same X-Company-Id, so a legitimate upload always matches; a session from the
  // other company falls into the existing session_not_found 404 and reveals
  // nothing more than an unknown id already did.
  let rowQ = sb
    .from('pending_slip_uploads')
    .select('id, r2_key, content_type, content_hash, content_size, status, expires_at')
    .eq('upload_session_id', sessionId);
  rowQ = scopeToCompany(rowQ, c);
  const { data: row, error: fetchErr } = await rowQ.maybeSingle();
  if (fetchErr) return c.json({ error: 'db_fetch_failed', reason: fetchErr.message }, 500);
  if (!row) return c.json({ error: 'session_not_found' }, 404);

  const r = row as {
    id: string; r2_key: string; content_type: string; content_hash: string;
    content_size: number | null; status: string; expires_at: string;
  };
  if (r.status === 'uploaded') return c.json({ ok: true });
  if (r.status !== 'pending') {
    return c.json({ error: 'invalid_state', currentStatus: r.status }, 409);
  }
  if (isExpired(r.expires_at)) return c.json({ error: 'session_expired' }, 410);

  const contentType = c.req.header('content-type') ?? '';
  if (contentType !== r.content_type) {
    return c.json({ error: 'invalid_request', reason: 'content-type mismatch with init' }, 400);
  }

  const buf = await c.req.arrayBuffer();
  if (buf.byteLength <= 0 || buf.byteLength > MAX_SLIP_SIZE_BYTES) {
    return c.json({ error: 'invalid_request', reason: 'invalid body size' }, 400);
  }
  if (r.content_size != null && buf.byteLength !== r.content_size) {
    return c.json({ error: 'size_mismatch', expected: r.content_size, actual: buf.byteLength }, 400);
  }
  const digest = await crypto.subtle.digest('SHA-256', buf);
  const actualHash = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  if (!hashesMatch(actualHash, r.content_hash)) {
    return c.json({ error: 'hash_mismatch' }, 400);
  }

  await bindings.bucket.put(r.r2_key, buf, { httpMetadata: { contentType: r.content_type } });

  return c.json({ ok: true });
});

slips.post('/:session/confirm', async (c) => {
  const sessionId = c.req.param('session');
  const sb = c.get('supabase');
  let bindings;
  try { bindings = slipBindings(c.env); }
  catch (e) { return c.json({ error: 'r2_not_configured', reason: (e as Error).message }, 500); }

  // Same isolation boundary as /upload — see the note there. The status UPDATEs
  // below stay keyed on upload_session_id alone: they are reachable only through
  // this scoped fetch, which has already proved the row is the active company's.
  let rowQ = sb
    .from('pending_slip_uploads')
    .select('id, r2_key, content_size, status')
    .eq('upload_session_id', sessionId);
  rowQ = scopeToCompany(rowQ, c);
  const { data: row, error: fetchErr } = await rowQ.maybeSingle();
  if (fetchErr) return c.json({ error: 'db_fetch_failed', reason: fetchErr.message }, 500);
  if (!row) return c.json({ error: 'session_not_found' }, 404);

  const r = row as { id: string; r2_key: string; content_size: number | null; status: string };
  if (r.status === 'uploaded') return c.json({ ok: true });
  if (r.status !== 'pending') {
    return c.json({ error: 'invalid_state', currentStatus: r.status }, 409);
  }

  const head = await r2Head(bindings.bucket, r.r2_key);
  if (!head) return c.json({ error: 'file_not_in_r2' }, 404);

  if (r.content_size != null && head.size !== r.content_size) {
    await sb.from('pending_slip_uploads')
      .update({ status: 'failed', error_msg: 'size_mismatch' })
      .eq('upload_session_id', sessionId);
    await bindings.bucket.delete(r.r2_key).catch(() => {});
    return c.json({ error: 'size_mismatch', expected: r.content_size, actual: head.size }, 400);
  }

  const { error: updateErr } = await sb
    .from('pending_slip_uploads')
    .update({ status: 'uploaded' })
    .eq('upload_session_id', sessionId);
  if (updateErr) return c.json({ error: 'db_update_failed', reason: updateErr.message }, 500);

  return c.json({ ok: true });
});

export default slips;
