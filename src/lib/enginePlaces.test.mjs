// Page tabs go back to the record a Supply chain screen was left on (24 Nov 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.sessionStorage = {
  getItem: k => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};

const { lastEnginePath, rememberEnginePath, forgetEnginePath, isResume, RESUME, ENGINE_PLACES_KEY, keepEngineSignIn, keptEngineSignIn, forgetEngineSignIn, engineSignInOwner, clearEngineFrame } = await import('./enginePlaces.ts');

test('each menu keeps its own last record', () => {
  store.clear();
  rememberEnginePath('/projects/list', '/beta/projects/42');
  rememberEnginePath('/projects/calendar', '/beta/calendar?month=2026-11');
  assert.equal(lastEnginePath('/projects/list'), '/beta/projects/42');
  assert.equal(lastEnginePath('/projects/calendar'), '/beta/calendar?month=2026-11');
  assert.equal(lastEnginePath('/projects/defects'), null);
});

test('a broken or foreign stored value is ignored', () => {
  store.set(ENGINE_PLACES_KEY, '{not json');
  assert.equal(lastEnginePath('/projects/list'), null);
  store.set(ENGINE_PLACES_KEY, JSON.stringify({ '/a': '//evil.example', '/b': 7, '/c': '/ok' }));
  assert.equal(lastEnginePath('/a'), null);
  assert.equal(lastEnginePath('/b'), null);
  assert.equal(lastEnginePath('/c'), '/ok');
});

test('only a page tab click resumes', () => {
  assert.equal(isResume(RESUME), true);
  assert.equal(isResume(null), false);
  assert.equal(isResume(undefined), false);
  assert.equal(isResume({ resume: 'yes' }), false);
});

const DAY_MS = 24 * 3600e3;
const SESSION = { site: 'https://engine.example', token: 'tok', sessionPass: null };

test('a kept engine sign-in serves the same person with the same access until it is a day old', () => {
  store.clear();
  const owner = engineSignInOwner({ id: 'u1', role: 'management', permissions: ['a'], access: { scSales: 'full' } });
  keepEngineSignIn(owner, { session: SESSION, signedInAt: Date.now() - 1000 });
  assert.deepEqual(keptEngineSignIn(owner, DAY_MS)?.session, SESSION);
  assert.notEqual(keptEngineSignIn(null, DAY_MS), null);
  const demoted = engineSignInOwner({ id: 'u1', role: 'management', permissions: ['a'], access: { scSales: 'view' } });
  assert.equal(keptEngineSignIn(demoted, DAY_MS), null);
  keepEngineSignIn(owner, { session: SESSION, signedInAt: Date.now() - DAY_MS });
  assert.equal(keptEngineSignIn(owner, DAY_MS), null);
});

test('a forgotten or broken engine sign-in is not used', () => {
  store.clear();
  const owner = engineSignInOwner({ id: 'u1', role: 'management', permissions: [], access: undefined });
  keepEngineSignIn(owner, { session: SESSION, signedInAt: Date.now() });
  forgetEngineSignIn();
  assert.equal(keptEngineSignIn(owner, DAY_MS), null);
  store.set('conts.engineSignIn.v1', JSON.stringify({ owner, signedInAt: Date.now(), session: { site: 'x' } }));
  assert.equal(keptEngineSignIn(owner, DAY_MS), null);
});

// Experience walk W8-42: /sales/orders kept reopening a sales order that did not exist.
test('a record the frame could not find is forgotten; a menu left elsewhere keeps its place', () => {
  store.clear();
  rememberEnginePath('/sales/orders', '/scm/sales-orders/999999');
  rememberEnginePath('/purchasing/orders', '/scm/purchase-orders/abc');
  forgetEnginePath('/sales/orders', '/scm/sales-orders/999999');
  assert.equal(lastEnginePath('/sales/orders'), null);
  assert.equal(lastEnginePath('/purchasing/orders'), '/scm/purchase-orders/abc');
  rememberEnginePath('/sales/orders', '/scm/sales-orders/123');
  forgetEnginePath('/sales/orders', '/scm/sales-orders/999999');
  assert.equal(lastEnginePath('/sales/orders'), '/scm/sales-orders/123');
});

test('sign-out tells the supply chain frame, at its own address, and waits for its answer', async () => {
  const heard = new Set();
  globalThis.window = { addEventListener: (_t, f) => heard.add(f), removeEventListener: (_t, f) => heard.delete(f) };
  const sent = [];
  const target = { postMessage: (data, origin) => {
    sent.push([data.type, origin]);
    queueMicrotask(() => heard.forEach(f => f({ source: target, origin, data: { type: 'conts:cleared' } })));
  } };
  await clearEngineFrame({ contentWindow: target, src: 'https://engine.example/#x' }, 5000);
  assert.deepEqual(sent, [['conts:sign-out', 'https://engine.example']]);
  assert.equal(heard.size, 0);
  await clearEngineFrame(null);
  delete globalThis.window;
});

