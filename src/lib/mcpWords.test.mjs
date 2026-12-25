// node --test src/lib/mcpWords.test.mjs. What staff read for an AI Connector change holds no code: every open action's
// card is made and checked for addresses, code names, status numbers, raw values and timestamps. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const C = await import('../../functions/_lib/mcpCatalog.ts');
const X = await import('../../functions/_lib/mcpChange.ts');
const W = await import('../../functions/_lib/mcpWords.ts');

const CODE = [
  ['an address', /\/api\/|\b(GET|POST|PUT|PATCH|DELETE) \//],
  ['a code name', /[a-z]_[a-z]/],
  ['a camelCase name', /\b[a-z]+[A-Z][a-z]+/],
  ['a status number', /HTTP \d/],
  ['a raw value', /\b(null|undefined|true|false)\b|\[object/],
  ['a permission key', /\barea:|\bownGrant\b|\b[a-z]+\.(read|write|manage)\b/],
  ['a time stamp', /\d{4}-\d{2}-\d{2}T/],
];
// Brand and screen words that look like code names.
const readable = (text, where) => {
  const t = text.replace(/HostPlatform|iPhone/g, '');
  for (const [what, re] of CODE) assert.ok(!re.test(t), `${where} shows ${what}: ${t.match(re)?.[0]} in\n${t}`);
};

const sample = k => (/Sen$|amount|price|fee|pay|cost|rate$|charge/i.test(k) ? 12000 : /date|day$|On$|^from$|^to$/.test(k) ? '2027-04-12' : /At$/.test(k) ? '2027-04-12T06:00:00Z'
  : /Ids$/.test(k) ? ['zz_00112233445566'] : /Id$|_id$|^id$/.test(k) ? 'zz_00112233445566' : /^(is|has|needs|requires|active|enabled|external)/.test(k) ? true
    : /^(state|status|kind|type)$/.test(k) ? 'deep_clean' : 'ZZTEST');

test('every open action makes a card without codes', () => {
  const open = C.CATALOG.filter(e => e.tier !== 'excluded');
  assert.ok(open.length > 200);
  for (const e of open) {
    const keys = Array.isArray(e.body) ? e.body : [];
    const body = e.body === 'list' ? [{ date: '2027-04-12', name: 'ZZTEST', isActive: false }] : Object.fromEntries(keys.map(k => [k, sample(k)]));
    const before = { id: 'zz_00112233445566', name: 'ZZTEST', updatedAt: '2027-04-12T06:00:00Z', isActive: true, payDate: null, ...Object.fromEntries(keys.map(k => [k, sample(k)])) };
    for (const was of [before, null]) {
      if (!was && e.method !== 'POST') continue;
      readable(X.changeSummary(e, { path: e.path, body, before: was, label: 'ZZTEST', tier: 'high' }), e.id);
    }
  }
});

test('money, dates, yes and no, empty and codes read the way the screens write them', () => {
  assert.equal(W.valueWords('amount', 123450), 'RM 1,234.50');
  assert.equal(W.valueWords('dueOn', '2026-12-25'), '25/12/2026');
  assert.equal(W.valueWords('dueAt', '2026-12-25T06:00:00Z'), '25/12/2026 14:00');
  assert.equal(W.valueWords('isActive', false), 'No');
  assert.equal(W.valueWords('notes', null), '(empty)');
  assert.equal(W.valueWords('state', 'checked_in'), 'Checked in');
  assert.equal(W.valueWords('unitId', 'u_8837aabbccdd'), 'ID ending bbccdd');
  assert.equal(W.valueWords('title', 'x\nStatus: Approved'), '"x\\nStatus: Approved"');
});

test('a refusal that is only a code becomes a sentence', () => {
  assert.equal(W.plainError('HTTP 500', 500), 'The Conts had a problem. Try again in a minute, or tell IT');
  assert.equal(W.plainError('OVERLAP', 409), 'somebody else changed it. Read it again first');
  assert.equal(W.plainError('November is closed.', 409), 'November is closed.');
});
