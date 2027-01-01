// node --test src/lib/aiUsageEveryCall.test.mjs. Every Anthropic call on the rental side is recorded
// (functions/_lib/aiUsage.ts), so each company can be billed for its own. The engine has its own copy of this check
// (engine/backend/src/services/aiUsageEveryCall.test.ts). fetch is replaced; nothing leaves this test. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));

const root = new URL('../../', import.meta.url);
const read = f => readFileSync(new URL(f, root), 'utf8');
const files = ['functions', 'worker', 'mail-inbound-worker', 'src', 'engine/frontend/src'].flatMap(dir =>
  readdirSync(new URL(dir, root), { recursive: true }).map(f => `${dir}/${f}`)
    .filter(f => /\.(ts|tsx|js|mjs)$/.test(f) && !/\.test\.|node_modules/.test(f)));
const CALLS_AI = /anthropic\.com|["']anthropic-version["']|["']@anthropic-ai\/|["']@ai-sdk\//i;

test('the only rental-side file that calls Anthropic is aiDraft.ts', () => {
  assert.ok(files.length > 500);
  // A new file here must record its calls with recordAiCall, and then be added with a check like the one below.
  assert.deepEqual(files.filter(f => CALLS_AI.test(read(f))), ['functions/_lib/aiDraft.ts']);
});

test('aiDraft.ts asks in one place, and records both an answer and a failure there', () => {
  const text = read('functions/_lib/aiDraft.ts');
  assert.equal(text.match(/\bfetch\(/g).length, 1);
  assert.equal(text.match(/recordAiCall\(env, call, MODEL, /g).length, 2);
});

test('the function the recorder calls is the one migration 0593 makes, for pos_app', () => {
  const sql = read('migrations-pg/0593_rental_ai_usage.sql');
  assert.match(sql, /create or replace function pos\.record_ai_usage\(/);
  assert.match(sql, /grant execute on function pos\.record_ai_usage\([^)]*\) to pos_app/);
  assert.match(read('functions/_lib/aiUsage.ts'), /SELECT pos\.record_ai_usage\((\?, ){8}\?\)/);
});

const U = await import('../../functions/_lib/aiUsage.ts');
const D = await import('../../functions/_lib/aiDraft.ts');

test('a row holds the counts Anthropic gave, and nothing that was asked or answered', () => {
  const body = JSON.stringify({ model: 'claude-sonnet-5-5-x', content: [{ type: 'text', text: 'ZZTEST reply' }],
    usage: { input_tokens: 700, output_tokens: 90, cache_read_input_tokens: 5, cache_creation_input_tokens: 6 } });
  assert.deepEqual(U.usageValues('guest_message_draft', 'claude-sonnet-5-5', 200, body),
    ['guest_message_draft', 'claude-sonnet-5-5-x', 700, 90, 5, 6, true, null, 200]);
  assert.deepEqual(U.usageValues('f', 'm', 429, '{"type":"error","error":{"type":"rate_limit_error","message":"slow down"}}'),
    ['f', 'm', 0, 0, 0, 0, false, 'rate_limit_error: slow down', 429]);
  assert.deepEqual(U.usageValues('f', 'm', 502, '<html>'), ['f', 'm', 0, 0, 0, 0, false, 'HTTP 502', 502]);
  assert.deepEqual(U.usageValues('f', 'm', null, new Error('no network')), ['f', 'm', 0, 0, 0, 0, false, 'Error: no network', null]);
});

test('a draft comes back without waiting for the record, and a record that cannot be written changes nothing', async () => {
  const kept = [], logged = [], real = globalThis.fetch, warn = console.warn;
  const env = { ANTHROPIC_API_KEY: 'zztest', HYPERDRIVE: { connectionString: 'postgres://zz:zz@127.0.0.1:1/zz' } };
  const review = { channel: 'airbnb', guestName: 'ZZTEST', unit: null, score: '5', comment: null, categories: [], tags: [] };
  console.warn = (...a) => logged.push(a.join(' '));
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({ content: [{ type: 'text', text: 'Thank you.' }], usage: {} }));
    assert.deepEqual(await D.draftReviewReply(env, review, p => kept.push(p)), { ok: true, text: 'Thank you.' });
    assert.equal(logged.length, 0, 'answered before the record was tried to its end');
    globalThis.fetch = async () => { throw new Error('ZZTEST down'); };
    assert.equal((await D.draftReviewReply(env, review, p => kept.push(p))).ok, false);
    await Promise.all(kept);
  } finally { globalThis.fetch = real; console.warn = warn; }
  assert.equal(logged.length, 2);
  assert.match(logged[0], /^\[ai-usage\] review_reply_draft not recorded:/);
});
