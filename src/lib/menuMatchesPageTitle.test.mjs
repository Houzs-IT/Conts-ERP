// node --test src/lib/menuMatchesPageTitle.test.mjs. A menu entry and the page it opens use one name (experience lift,
// card W-B, 26 Dec 2026): the walkers found "Creditor ageing" opening "Accounting · AP Aging", "Stock" opening
// "Inventory", "Racks & bins" opening "Warehouse". Each Dream Crafter menu entry (src/lib/navigation.ts) and each
// finance screen (src/lib/scmEngine.ts LEDGER_SCREENS) is followed to the engine page it opens (engine/frontend
// App.tsx), and the page's own <PageHeader title="..."> must say the menu's words. A page whose title is not a plain
// literal (built from data, or drawn by its own header) cannot be read here and is counted as skipped; the test
// still needs enough pages checked that it cannot pass by reading nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const FE = join(ROOT, 'engine/frontend/src');

/* Menu entries left out on purpose, each with its reason. */
const SKIP = new Map([
  ['consignmentOrder', 'Consignment is switched off for The Conts (SWITCHED_OFF_AREAS).'],
  ['consignmentNotes', 'Consignment is switched off for The Conts (SWITCHED_OFF_AREAS).'],
  ['consignmentReturn', 'Consignment is switched off for The Conts (SWITCHED_OFF_AREAS).'],
  ['purchaseConsignment', 'Consignment is switched off for The Conts (SWITCHED_OFF_AREAS).'],
  ['purchaseConsignmentReceive', 'Consignment is switched off for The Conts (SWITCHED_OFF_AREAS).'],
  ['purchaseConsignmentReturn', 'Consignment is switched off for The Conts (SWITCHED_OFF_AREAS).'],
  ['commission', 'One page file draws two titles (My commission for a salesperson, Commission for management); the reader takes the first.'],
]);

const app = read('engine/frontend/src/App.tsx');
const imports = {};
for (const m of app.matchAll(/import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/g)) imports[m[1]] = m[2];
for (const m of app.matchAll(/import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]/g)) for (const n of m[1].split(',')) imports[n.trim().split(/\s+as\s+/).pop()] = m[2];
for (const m of app.matchAll(/const\s+(\w+)\s*=\s*lazy\w*\(\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]/g)) imports[m[1]] = m[2];
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, (c) => '\\' + c);

/** The literal title of the page an engine address opens, or null when it cannot be read. */
function titleOf(enginePath) {
  if (enginePath.includes('?')) return null;
  const line = new RegExp(`path="${esc(enginePath)}"[^\\n]*`).exec(app)?.[0] ?? '';
  const comp = [...line.matchAll(/<([A-Z]\w+)/g)].map((x) => x[1]).find((c) => !/Guard|Suspense|Navigate|Shell|Boundary/.test(c));
  const file = comp && imports[comp];
  if (!file) return null;
  for (const ext of ['.tsx', '.ts', '/index.tsx']) {
    const p = resolve(FE, file + ext);
    if (!existsSync(p)) continue;
    const m = /<PageHeader[\s\S]{0,400}?title=(?:"([^"]+)"|\{['"`]([^'"`$]+)['"`]\})/.exec(readFileSync(p, 'utf8'));
    return m ? (m[1] ?? m[2]) : null;
  }
  return null;
}

const nav = read('src/lib/navigation.ts');
const scm = read('src/lib/scmEngine.ts');
const ENGINE_PATH = Object.fromEntries([...scm.matchAll(/^\s*'([^']+)': '([^']+)',/gm)].map((m) => [m[1], m[2]]));
const menu = [
  ...[...nav.matchAll(/\{ key: '([^']+)', label: '([^']+)'[^{}]*?path: '([^']+)'/g)]
    .filter((m) => ENGINE_PATH[m[3]]).map((m) => ({ key: m[1], label: m[2], engine: ENGINE_PATH[m[3]] })),
  ...[...scm.matchAll(/\{ slug: '([^']+)', label: '([^']+)', enginePath: '([^']+)' \}/g)].map((m) => ({ key: m[1], label: m[2], engine: m[3] })),
];

test('every Dream Crafter and finance menu entry says what its page title says', () => {
  const checked = [];
  const wrong = [];
  for (const m of menu) {
    if (SKIP.has(m.key)) continue;
    const title = titleOf(m.engine);
    if (title == null) continue;
    checked.push(m.key);
    if (title !== m.label) wrong.push(`${m.key}: menu "${m.label}", page "${title}" (${m.engine})`);
  }
  assert.ok(checked.length >= 25, `only ${checked.length} pages could be read: the reader broke`);
  assert.deepEqual(wrong, []);
});

test('every skipped entry is still in the menu, so the list cannot rot', () => {
  const keys = new Set(menu.map((m) => m.key));
  assert.deepEqual([...SKIP.keys()].filter((k) => !keys.has(k)), []);
});
