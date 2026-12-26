// node --test src/lib/taskDue.test.mjs. The overdue sweep and the Background jobs health card share one
// definition of "past due" (functions/_lib/taskDue.ts). They used to differ: the sweep required an ISO
// timestamp in due_at while the card accepted any string, so a date-only due_at was counted by the card
// daily and never marked by the sweep. Real SQL on PGlite; synthetic rows only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`export async function resolve(s, c, next) {
  try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[a-z]+$/.test(s)) return next(s + '.ts', c); throw e; }
}`));
const { OVERDUE_TASKS_SQL, UNREADABLE_DUE_TASKS_SQL, mytDayOf } = await import('../../functions/_lib/taskDue.ts');
const { PGlite } = await import('@electric-sql/pglite');

const db = new PGlite();
await db.query(`CREATE TABLE tasks (id text PRIMARY KEY, state text NOT NULL, kind text NOT NULL, due_at text)`);
const now = '2026-12-26T10:00:00.000Z';
const rows = [
  ['iso-past', 'open', 'repair', '2026-12-25T03:00:00.000Z'],
  ['iso-future', 'open', 'repair', '2027-01-05T03:00:00.000Z'],
  ['date-past', 'assigned', 'inspection', '2026-12-20'],
  ['date-today-myt', 'open', 'repair', '2026-12-26'],
  ['garbage', 'reopened', 'repair', '20/12/2026'],
  ['no-due', 'open', 'repair', null],
  ['done-past', 'done', 'repair', '2026-12-20T03:00:00.000Z'],
  ['clean-kind', 'open', 'turnover', '2026-12-20T03:00:00.000Z'],
];
for (const [id, state, kind, due] of rows) {
  await db.query(`INSERT INTO tasks (id, state, kind, due_at) VALUES ($1, $2, $3, $4)`, [id, state, kind, due]);
}
const positional = (sql) => { let n = 0; return sql.replace(/\?/g, () => `$${++n}`); };

test('the sweep and the card select the same rows: ISO past due and date-only past due, nothing else', async () => {
  const r = await db.query(`SELECT id FROM tasks WHERE ${positional(OVERDUE_TASKS_SQL)} ORDER BY id`, [now, mytDayOf(now)]);
  assert.deepEqual(r.rows.map((x) => x.id), ['date-past', 'iso-past']);
});

test('a due date neither shape can read is counted, not invisible', async () => {
  const r = await db.query(`SELECT id FROM tasks WHERE ${UNREADABLE_DUE_TASKS_SQL}`);
  assert.deepEqual(r.rows.map((x) => x.id), ['garbage']);
});

test('a date-only due_at falls due when its Malaysia day is over, not before', async () => {
  const evening = '2026-12-26T15:00:00.000Z';
  const r1 = await db.query(`SELECT id FROM tasks WHERE ${positional(OVERDUE_TASKS_SQL)} AND id = 'date-today-myt'`, [evening, mytDayOf(evening)]);
  assert.equal(r1.rows.length, 0);
  const pastMidnight = '2026-12-26T16:30:00.000Z';
  const r2 = await db.query(`SELECT id FROM tasks WHERE ${positional(OVERDUE_TASKS_SQL)} AND id = 'date-today-myt'`, [pastMidnight, mytDayOf(pastMidnight)]);
  assert.equal(r2.rows.length, 1);
});
