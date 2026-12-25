import assert from 'node:assert/strict';
import { register } from 'node:module';
import { test } from 'node:test';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));

const said = [];
globalThis.window = { dispatchEvent: e => { said.push(e.detail); return true; } };
const { ApiFailure, notifyFailure } = await import('./api.ts');
const told = e => { said.length = 0; notifyFailure(e); return said[0]; };

test('a refused form says which field needs a fix', () => {
  assert.equal(
    told(new ApiFailure(422, 'VALIDATION', 'Some fields need a fix.', { resignedAt: 'Give the last working day.' })),
    'Some fields need a fix. Give the last working day.',
  );
});

test('a field message not written for people stays on the form', () => {
  assert.equal(told(new ApiFailure(422, 'VALIDATION', 'Some fields need a fix.', { form: 'Invalid input: expected string' })), 'Some fields need a fix.');
});

test('a refusal with no field keeps its own sentence', () => {
  assert.equal(told(new ApiFailure(403, 'FORBIDDEN', 'Your access does not include this.')), 'Your access does not include this.');
});
