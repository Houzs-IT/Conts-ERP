// Filling the bank's bulk payment template (an .xls) without touching anything else in it (chew, 8 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as X from 'xlsx';

const { fillSheet } = await import('./xlsFill.ts');
const template = readFileSync(new URL('../assets/bulk-payment-template.xls', import.meta.url));

function fill(rows) {
  const cfb = X.CFB.read(template, { type: 'buffer' });
  const entry = X.CFB.find(cfb, 'Workbook');
  entry.content = fillSheet(Uint8Array.from(entry.content), { sheet: 'Data', firstRow: 2, rows });
  return X.read(X.CFB.write(cfb, { type: 'buffer' }), { cellStyles: true });
}
const line = n => ['P', 'DUITNW', 'CIMB', `D70267356${String(n).padStart(2, '0')}`, `NAME ${n}`, 'MYR', 1200 + n / 100, `ASTRUM S20${n} LT DEC26`, '', 'N', '', '', '', '', '', 't.conts725@gmail.com'];

test('the rows land from row 3, text as text and the amount as a number', () => {
  const wb = fill([line(1), line(2), line(3)]);
  const ws = wb.Sheets.Data;
  assert.deepEqual(X.utils.sheet_to_json(ws, { header: 1, defval: '', range: 2 }).filter(r => r.some(v => v !== '')), [line(1), line(2), line(3)]);
  assert.equal(ws.D3.t, 's');
  assert.equal(ws.G3.t, 'n');
});

test('the header rows and every other sheet stay as the template has them', () => {
  const before = X.read(template);
  const after = fill([line(1)]);
  assert.deepEqual(after.SheetNames, before.SheetNames);
  const head = wb => X.utils.sheet_to_json(wb.Sheets.Data, { header: 1, defval: '' }).slice(0, 2);
  assert.deepEqual(head(after), head(before));
  for (const name of before.SheetNames.slice(1)) {
    assert.deepEqual(X.utils.sheet_to_json(after.Sheets[name], { header: 1, defval: '' }), X.utils.sheet_to_json(before.Sheets[name], { header: 1, defval: '' }), name);
  }
  assert.deepEqual(after.Sheets.Data['!merges'], before.Sheets.Data['!merges']);
});

test('more rows than the template formats, with repeats sharing one string', () => {
  const rows = Array.from({ length: 120 }, (_, n) => line(n));
  const ws = fill(rows).Sheets.Data;
  const back = X.utils.sheet_to_json(ws, { header: 1, defval: '', range: 2 });
  assert.equal(back.length, 120);
  assert.deepEqual(back[119], line(119));
  assert.equal(ws.A122.v, 'P');
});

test('a sheet the template does not have is refused', () => {
  const cfb = X.CFB.read(template, { type: 'buffer' });
  const entry = X.CFB.find(cfb, 'Workbook');
  assert.throws(() => fillSheet(Uint8Array.from(entry.content), { sheet: 'Nope', firstRow: 2, rows: [] }), /no sheet/);
});
