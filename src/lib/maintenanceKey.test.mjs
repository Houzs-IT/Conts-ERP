import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureKey, hasKey, NAME } from '../../scripts/maintenance-key.mjs';

const fake = (stdout, status = 0, putStatus = 0) => {
  const puts = [];
  const run = (args, input) => args[1] === 'put' ? (puts.push({ args, input }), { status: putStatus }) : { status, stdout };
  return { puts, run };
};

test('a Worker without the key gets one: 1: and 32 bytes', () => {
  const f = fake('[{"name":"OTHER","type":"secret_text"}]');
  assert.match(ensureKey('wrangler.toml', f.run), /^Made/);
  assert.equal(f.puts.length, 1);
  assert.equal(f.puts[0].input.slice(0, 2), '1:');
  assert.equal(Buffer.from(f.puts[0].input.slice(2), 'base64').length, 32);
  assert.ok(!f.puts[0].args.some((a) => a.includes(f.puts[0].input)), 'the key is never an argument');
});

test('a key that is there is never replaced', () => {
  const f = fake(`[{"name":"${NAME}","type":"secret_text"}]`);
  assert.match(ensureKey('wrangler.production.toml', f.run), /already there/);
  assert.equal(f.puts.length, 0);
});

test('an unreadable list makes no key', () => {
  for (const [out, status] of [['', 0], ['Authentication error', 1], ['[{"x":1}]', 0], ['no list', 0]]) {
    const f = fake(out, status);
    assert.throws(() => ensureKey('wrangler.toml', f.run), /No key was made/);
    assert.equal(f.puts.length, 0);
  }
  assert.equal(hasKey('[]'), false);
});

test('only the two known settings files, and a failed save is an error', () => {
  assert.throws(() => ensureKey('wrangler.review.toml', fake('[]').run), /Unknown settings file/);
  assert.throws(() => ensureKey('wrangler.toml', fake('[]', 0, 1).run), /could not be saved/);
});
