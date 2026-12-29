// The engine store review copy's data (scripts/review-engine): every phone screen is listed for the running-engine
// check (screens-check.mjs), and the build keeps away from any database but the copy's own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { statementsOf, targetProblem } from '../../scripts/review-engine/lib.mjs';
import { SCREENS, WALK } from '../../scripts/review-engine/screens.mjs';

async function load(entry) {
  const out = await build({ entryPoints: [entry], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

test('every supply chain and mail screen on the phone is in the list the running-engine check opens', async () => {
  const { navFor } = await load('src/lib/navigation.ts');
  const { ENGINE_PATH } = await load('src/lib/scmEngine.ts');
  const access = new Proxy({}, { get: () => 'full' });
  const onPhone = new Set();
  for (const group of navFor('management', true, access)) {
    if (group.phone === false) continue;
    for (const item of group.items) {
      if (item.phone === false) continue;
      for (const child of item.children ?? [item]) {
        if (child.phone !== false && (group.workspace === 'supply' || child.path.startsWith('/mail')) && ENGINE_PATH[child.path]) onPhone.add(ENGINE_PATH[child.path]);
      }
    }
  }
  assert.deepEqual([...onPhone].sort(), Object.keys(SCREENS).sort());
  assert.deepEqual(Object.keys(WALK).sort(), Object.keys(SCREENS).sort());
});

const REF = 'abcdefghijklmnopqrst';

test('the build writes only to the declared review project, or a database on this machine', () => {
  assert.equal(targetProblem('postgres://postgres@127.0.0.1:5432/copy', ''), null);
  assert.equal(targetProblem(`postgres://postgres:x@db.${REF}.supabase.co:5432/postgres`, REF), null);
  assert.equal(targetProblem(`postgres://postgres.${REF}:x@region.pooler.supabase.com:5432/postgres`, REF), null);
  assert.match(targetProblem(`postgres://postgres:x@db.${REF}.supabase.co/postgres`, ''), /name the review project/);
  assert.match(targetProblem('postgres://postgres:x@db.zzzzzzzzzzzzzzzzzzzz.supabase.co/postgres', REF), /not the declared/);
  assert.match(targetProblem(`postgres://postgres.${REF}:x@elsewhere.example/postgres`, REF), /not the declared/);
  assert.match(targetProblem(`postgres://postgres:x@db.${REF}.supabase.co/postgres?host=elsewhere.example`, REF), /may not carry settings/);
  assert.match(targetProblem('not an address', REF), /not an address/);
});

test('the live and the staging project are refused, whatever is declared', () => {
  for (const ref of ['cweomoenhsjvsxfsmiiw', 'ecgyrmblqfxvbfjlqkdq']) {
    assert.match(targetProblem(`postgres://postgres:x@db.${ref}.supabase.co/postgres`, ref), /live or the staging/);
    assert.match(targetProblem(`postgres://postgres.${ref}:x@region.pooler.supabase.com/postgres`, REF), /live or the staging/);
    assert.match(targetProblem('postgres://postgres@127.0.0.1/copy', ref), /live or the staging/);
  }
});

test('a dump loads without its psql commands and schema statements', () => {
  assert.deepEqual(statementsOf('\\restrict abc\nCREATE SCHEMA public;\nCREATE TABLE public.a (id int);\n\\unrestrict abc\n'), ['CREATE TABLE public.a (id int)']);
});
