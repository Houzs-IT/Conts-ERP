/** Where the review copy keeps what the outside services would have kept (claims, meetings, IT requests): the table
 *  `stand_in` of the copy's own schema (scripts/lib/review-clone.mjs). Only reached with env.REVIEW. */
import { type Env, all, one, run, json, fail, transaction } from './db';

export interface Stored<T> { id: string; owner: string | null; data: T }

export async function records<T>(env: Env, kind: string, owner?: string | null): Promise<Stored<T>[]> {
  const rows = await all<{ id: string; owner_id: string | null; data: string }>(env,
    `SELECT id, owner_id, data::text AS data FROM stand_in WHERE kind = ?${owner ? ' AND owner_id = ?' : ''} ORDER BY created_at DESC, id DESC LIMIT 500`,
    ...(owner ? [kind, owner] : [kind]));
  return rows.map(r => ({ id: r.id, owner: r.owner_id, data: JSON.parse(r.data) as T }));
}

export async function record<T>(env: Env, kind: string, id: string): Promise<Stored<T> | null> {
  const r = await one<{ id: string; owner_id: string | null; data: string }>(env, `SELECT id, owner_id, data::text AS data FROM stand_in WHERE kind = ? AND id = ?`, kind, id);
  return r ? { id: r.id, owner: r.owner_id, data: JSON.parse(r.data) as T } : null;
}

/** Runs a write of the copy with no other one beside it: a number is taken once, and what was checked (a free room, a
 *  request already made) still holds when the record goes in. `work` must use the env it is given. */
export const writing = <T>(env: Env, work: (tx: Env) => Promise<T>): Promise<T> => transaction(env, async tx => {
  await run(tx, `SELECT pg_advisory_xact_lock(hashtext('store-review:stand_in'))`);
  return work(tx);
});

/** A new record. Never overwrites one that is there. */
export async function add(env: Env, kind: string, id: string, owner: string | null, data: unknown): Promise<void> {
  await run(env, `INSERT INTO stand_in (kind, id, owner_id, data) VALUES (?, ?, ?, ?::text::jsonb)`, kind, id, owner, JSON.stringify(data));
}

/** A change to a record. */
export async function keep(env: Env, kind: string, id: string, owner: string | null, data: unknown): Promise<void> {
  await run(env, `INSERT INTO stand_in (kind, id, owner_id, data) VALUES (?, ?, ?, ?::text::jsonb)
    ON CONFLICT (kind, id) DO UPDATE SET data = excluded.data`, kind, id, owner, JSON.stringify(data));
}

/** The next whole number of a kind, for ids and document numbers. Asked inside `writing`; records are never removed. */
export async function nextNumber(env: Env, kind: string): Promise<number> {
  const r = await one<{ n: number }>(env, `SELECT count(*)::int AS n FROM stand_in WHERE kind = ?`, kind);
  return Number(r?.n ?? 0) + 1;
}

/** A file of a stand-in record, in the copy's own corner of the file store (review.ts puts the prefix on). */
export async function keepFile(env: Env, key: string, bytes: Uint8Array | ArrayBuffer, type: string): Promise<void> {
  await env.MEDIA?.put(`stand-in/${key}`, bytes as ArrayBuffer, { httpMetadata: { contentType: type } });
}

export async function sendFile(env: Env, key: string, name: string, type: string): Promise<Response> {
  const obj = await env.MEDIA?.get(`stand-in/${key}`);
  if (!obj) return fail('NOT_FOUND', 'That file could not be found.', 404);
  return new Response(obj.body, { headers: { 'content-type': type || 'application/octet-stream', 'content-disposition': `inline; filename="${name.replace(/[^A-Za-z0-9._-]/g, '_')}"`,
    'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
}

export const answer = (data: unknown, status = 200) => json(data as Record<string, unknown>, status);
export const missing = () => fail('NOT_FOUND', 'Not found.', 404);
