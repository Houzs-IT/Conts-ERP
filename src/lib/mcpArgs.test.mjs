// node --test src/lib/mcpArgs.test.mjs. Drill, 25 Dec 2026: a month, date, filter or argument the connector could not
// read was dropped, and it answered with this month's figures or a wider list. It is refused now. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { argRefusal, BAD_MONTH } = await import('../../functions/_lib/mcpArgs.ts');
const { resolvePeriod } = await import('../../functions/_lib/mcpConts4.ts');
const { CHANGE_TOOLS } = await import('../../functions/_lib/mcpChange.ts');
const src = f => readFileSync(new URL(`../../functions/_lib/${f}.ts`, import.meta.url), 'utf8');
const TODAY = '2026-12-25';
const search = { name: 'search', inputSchema: { properties: { query: {} } } }, whoami = { name: 'whoami', inputSchema: { properties: {} } };

test('an argument the tool does not take is named and refused, without its value', () => {
  const said = argRefusal([search], 'search', { query: 'x', branch: 'ZZTEST secret' });
  assert.match(said, /search does not take branch\. It takes: query/);
  assert.doesNotMatch(said, /ZZTEST/);
  assert.match(argRefusal([whoami], 'whoami', { month: '2026-11' }), /no arguments/);
  assert.match(argRefusal([search], 'search', ['x']), /must be an object/);
  assert.doesNotMatch(argRefusal([search], 'search', { '<b>x\n': 1 }), /[<\n]/);
});

test('declared arguments and the other names already accepted still work', () => {
  assert.equal(argRefusal([search], 'search', { query: 'x' }), null);
  assert.equal(argRefusal([search], 'search', { q: 'x' }), null);
  assert.equal(argRefusal([search], 'no_such_tool', { a: 1 }), null);
  for (const t of CHANGE_TOOLS) assert.equal(argRefusal(CHANGE_TOOLS, t.name, Object.fromEntries(Object.keys(t.inputSchema.properties).map(k => [k, 'x']))), null, t.name);
});

test('the check runs after the rate limit and the access check, and before anything is read or changed', () => {
  const s = src('mcpServer');
  assert.match(s, /const wrong = over \|\| hidden \? null : argRefusal\(TOOLS, name, args\);/);
  assert.match(s, /const acted = over \|\| hidden \|\| wrong \|\| cached \?/);
});

test('a period that cannot be read is refused, never replaced by the current one', () => {
  for (const a of [{ month: 'November 2026' }, { month: '2026-13' }, { month: '11/2026' }, { quarter: 'Q3' }, { year: '26' }, { period: 'month', month: 'last month' }]) {
    assert.ok(resolvePeriod(a, TODAY).error, JSON.stringify(a));
  }
  for (const a of [{ period: 'last_month', month: '2026-10' }, { period: 'month', from: '2026-10-01', to: '2026-10-31' }, { period: 'today', year: '2025' }]) {
    assert.match(resolvePeriod(a, TODAY).error, /does not use/, JSON.stringify(a));
  }
  assert.equal(resolvePeriod({}, TODAY).label, '2026-12');
  assert.equal(resolvePeriod({ month: '2026-11', year: '2026' }, TODAY).label, '2026-11');
  assert.equal(resolvePeriod({ period: 'Last month' }, TODAY).label, '2026-11');
  assert.equal(resolvePeriod({ quarter: '2026-q3' }, TODAY).label, '2026-q3');
  // As Houzs ERP and HRIS take it.
  for (const p of ['2026-11', '2026-q3', '2025']) assert.equal(resolvePeriod({ period: p }, TODAY).label, p);
  assert.match(resolvePeriod({ period: '2026-11', month: '2026-10' }, TODAY).error, /two different/);
});

test('every tool that takes a month refuses a bad one, and the export refuses a bad date or filter', () => {
  assert.match(BAD_MONTH, /2026-11/);
  assert.match(src('mcpServer'), /if \(!month\) \{ result = text\(BAD_MONTH, true\)/);
  assert.equal(src('mcpMoreTools').match(/return refuse\(BAD_MONTH/g).length, 2);
  assert.match(src('mcpMoreTools'), /Nothing was exported/);
  assert.match(src('mcpMoreTools'), /This list does not filter by/);
});

test('a record cut to fit says so', () => {
  assert.match(src('mcpServer'), /truncated: true, shownCharacters: MAX_RESULT_CHARS, fullCharacters: full\.length/);
});

test('the period argument does not hide that a month, quarter or year may be given there', async () => {
  const { CONTS4_TOOLS } = await import('../../functions/_lib/mcpConts4Tools.ts');
  const p = CONTS4_TOOLS.find(t => t.name === 'company_report').inputSchema.properties.period;
  assert.equal(p.enum, undefined);
  assert.match(p.description, /2026-11, 2026-q3, 2026/);
});
