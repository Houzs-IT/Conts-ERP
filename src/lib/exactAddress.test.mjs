// node --test src/lib/exactAddress.test.mjs. One spelling per API address: the permission lists compare the address
// letter for letter, so an address spelled another way is answered 404 before any of them is read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { exactAddress } = await import('../../functions/_lib/mcpRoutes.ts');
const { routeAreas } = await import('../../functions/_lib/access.ts');

const source = readFileSync(new URL('../../functions/_lib/apiRoutes.generated.ts', import.meta.url), 'utf8');
const table = text => [...text.matchAll(/\{ path: '([^']+)', method: '([A-Z]*)'/g)].map(([, path, method]) => ({ path, method }));
const [reads, writes] = source.split('export function apiWriteRoutes').map(table);
const ask = route => route.path.replace(/:\w+\*/g, 'x/y').replace(/:\w+/g, 'Ab-12');
const capital = s => s[0].toUpperCase() + s.slice(1);

test('every address in the route table opens as written, ids in any case', () => {
  assert.ok(reads.length > 200 && writes.length > 200);
  for (const [routes, any] of [[reads, 'GET'], [writes, 'POST']]) {
    for (const r of routes) assert.equal(exactAddress(routes, ask(r), r.method || any), true, `${r.method} ${r.path}`);
    for (const r of routes) assert.equal(exactAddress(routes, `${ask(r)}/`, r.method || any), true, `${r.method} ${r.path}/`);
  }
});

test('a capital letter in any fixed part of any address is refused', () => {
  for (const [routes, any] of [[reads, 'GET'], [writes, 'POST']]) {
    for (const r of routes) {
      const fixed = r.path.split('/');
      const asked = ask(r).split('/');
      fixed.forEach((seg, i) => {
        if (!seg || seg.startsWith(':')) return;
        const path = asked.map((s, j) => (j === i ? capital(s) : s)).join('/');
        assert.equal(exactAddress(routes, path, r.method || any), false, `${r.method} ${path}`);
      });
    }
  }
});

test('why it matters: the area lists know one spelling only', () => {
  assert.ok(routeAreas('GET', '/api/payroll'));
  assert.equal(routeAreas('GET', '/api/Payroll'), null);
});

test('the session middleware asks before the public list and the permissions', () => {
  const m = readFileSync(new URL('../../functions/api/_middleware.ts', import.meta.url), 'utf8');
  const handle = m.slice(m.indexOf('const handle:'));
  const at = handle.indexOf('exactAddress(');
  assert.ok(at > 0 && at < handle.indexOf('PUBLIC.has(') && at < handle.indexOf('accessFor('));
});
