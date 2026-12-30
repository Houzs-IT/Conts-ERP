// The engine store review copy's data (scripts/review-engine): every phone screen is listed for the running-engine
// check (screens-check.mjs), and the build keeps away from any database but the copy's own.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { statementsOf, targetProblem } from '../../scripts/review-engine/lib.mjs';
import { SCREENS, WALK } from '../../scripts/review-engine/screens.mjs';
import { seed as seedEngine } from '../../scripts/review-engine/seed.mjs';
import { OFFICE, seed as seedApp } from '../../scripts/lib/review-seed.mjs';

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

/** What a seed inserts, by the table name each seed writes, keeping nothing: enough of the SQL client for both builds. */
async function inserted(run) {
  const rows = new Map();
  const tx = (first) => {
    if (typeof first === 'string') return { name: first };
    if (!first?.raw) return { rows: [first].flat() };
    return (strings, ...values) => Promise.resolve([]);
  };
  const client = (first, ...values) => {
    if (!first?.raw) return tx(first);
    const table = values[0]?.name;
    if (!table || !values[1]?.rows || !/insert into/i.test(first[0])) return Promise.resolve([]);
    const kept = rows.get(table) ?? rows.set(table, []).get(table);
    const added = values[1].rows.map((row) => ({ id: kept.length + 1, ...row }));
    kept.push(...added);
    return Promise.resolve(added);
  };
  client.unsafe = async () => [];
  client.json = (value) => value;
  await run(client);
  return rows;
}

test('every unit and repair the app copy shows is in the engine copy too, so a bill or a receipt for it saves', async () => {
  const today = '2026-12-30';
  const app = await inserted((tx) => seedApp(tx, { office: 'x', cleaner: 'x', technician: 'x' }, today));
  const engine = await inserted((tx) => seedEngine(tx, today, []));
  for (const table of ['properties', 'owners', 'units', 'maintenance_issues']) {
    const has = new Set((engine.get(`pos.${table}`) ?? []).map((row) => row.id));
    const shown = app.get(table) ?? [];
    assert.ok(shown.length > 1, `the app copy shows more than one row of ${table}`);
    assert.deepEqual(shown.filter((row) => !has.has(row.id)).map((row) => row.id), [], table);
  }
});

test('the exhibition project has a chat note by someone else, so the reviewer sees the report buttons', async () => {
  const engine = await inserted((tx) => seedEngine(tx, '2026-12-30', []));
  const reviewer = engine.get('public.users').find((row) => row.name === OFFICE.name);
  const fair = engine.get('public.projects').find((row) => row.code === 'DEMO-004');
  assert.equal(fair.project_kind, 'exhibition'); // a renovation project's page has no chat
  const notes = (engine.get('public.project_activity') ?? []).filter((row) => row.project_id === fair.id && row.action === 'note' && row.note);
  assert.ok(notes.some((row) => row.user_id && row.user_id !== reviewer.id));
});
