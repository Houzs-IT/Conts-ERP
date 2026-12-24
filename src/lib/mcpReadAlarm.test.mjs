// node --test src/lib/mcpReadAlarm.test.mjs. The notice about unusually heavy AI reading (functions/_lib/mcpReadAlarm.ts):
// it tells management, and never limits an answer. Synthetic data only (ZZTEST).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const R = await import('../../functions/_lib/mcpReadAlarm.ts');
const { hour, day } = R.READ_ALARM;

test('the size of an answer: its text, and its files counted one by one', () => {
  assert.deepEqual(R.sizeOf([{ type: 'text', text: 'abcd' }, { type: 'image' }, { type: 'resource' }]), { chars: 4, files: 2 });
});

test('a busy day of questions is quiet; an hour or a day far beyond it is not', () => {
  const none = { chars: 0, files: 0 };
  assert.equal(R.alarmFor({ chars: 600_000, files: 10 }, { chars: 4_000_000, files: 50 }), null);
  assert.equal(R.alarmFor({ ...none, chars: hour.chars }, none), 'hour');
  assert.equal(R.alarmFor({ ...none, files: hour.files }, none), 'hour');
  assert.equal(R.alarmFor(none, { ...none, chars: day.chars }), 'day');
});

test('over the mark: one notice to management a day, and a fault never reaches the answer', async () => {
  const ran = [];
  const env = { TX: { unsafe: async (sql, params) => {
    ran.push({ sql, params });
    if (/SUM\(result_chars\)/.test(sql)) return [{ hc: String(hour.chars), hf: '0', dc: String(hour.chars), df: '0' }];
    if (/FROM users/.test(sql)) return [{ id: 'ZZ-BOSS', email: null }];
    if (/INSERT INTO user_notifications/.test(sql)) return [{ user_id: 'ZZ-BOSS' }];
    return [{ x: 1, n: 1, ok: 1 }];
  } } };
  await R.checkReadAlarm(env, { id: 'ZZ1', fullName: 'ZZTEST Person' }, Date.parse('2026-12-26T18:00:00Z'));
  const sent = ran.find(r => /INSERT INTO user_notifications/.test(r.sql));
  assert.ok(sent, 'a notice was written');
  const [row] = JSON.parse(sent.params[0]);
  assert.equal(row.dedupe_key, 'ai-reading:ZZ1:2026-12-27', 'once per person a day, Malaysia time');
  assert.equal(row.link, '/system/ai-connector');
  const orig = console.error; console.error = () => {};
  try { await R.checkReadAlarm({ TX: { unsafe: async () => { throw new Error('down'); } } }, { id: 'ZZ1', fullName: 'x' }); } finally { console.error = orig; }
});
