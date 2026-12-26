/* ONE NAME PER THING ON THE PROCUREMENT, PRODUCTION AND WAREHOUSE SCREENS (experience lift, card W-B, 26 Dec 2026).
 *
 * The walkers found one thing under three names on one screen: a supplier's prices were "SKU Pricing" on the tab,
 * "SKU mappings" on the card, "Export Bindings" and "Add SKU Mappings" on the buttons and a "supplier binding" in the
 * product drawer. The cost card said "Product Maintenance Cost" and "binding gap"; MRP said "Regenerate", "Re-bind WH"
 * and "Proceed PO"; a stock transfer said "(unclassified)" and "Post Transfer". docs/vocabulary/rename-map.csv
 * records each pair; this test keeps the retired forms off the engine's screens. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

const RETIRED: ReadonlyArray<readonly [pattern: RegExp, use: string]> = [
  [/>\s*SKU Pricing\s*</, 'Supplier prices'],
  [/>\s*SKU mappings\s*</i, 'Supplier prices'],
  [/(?:Export|Import) Bindings/, 'Export prices / Import prices'],
  [/Add SKU Mappings/, 'Add SKUs'],
  [/No SKU mappings yet/, 'No prices yet for this supplier'],
  [/Add supplier binding|fix in Binding|Fix in Binding|binding gap/, 'supplier price'],
  [/Product Maintenance [Cc]ost/, 'Cost'],
  [/Cost \(anchor\)/, 'Cost'],
  [/["'`]Re-bind WH["'`]|["'`]Regenerate["'`]/, 'Reassign warehouse / Recalculate'],
  [/Proceed PO \(|>\s*Proceed PO\s*</, 'Make PO'],
  [/["'`]Post Transfer["'`]|["'`]\(unclassified\)["'`]/, 'Move stock / No options'],
  [/released back to the picker/, 'can be ordered again'],
];

const sources = (dir = SRC): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});
const stripComments = (s: string): string => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

describe('one name per thing on the procurement, production and warehouse screens', () => {
  const files = sources().map((abs) => [relative(SRC, abs).replace(/\\/g, '/'), stripComments(readFileSync(abs, 'utf8'))] as const);

  it('read the real tree, and the patterns fire on what they retire', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(RETIRED[0][0].test('>\n          SKU Pricing\n          <span')).toBe(true);
    expect(RETIRED[2][0].test('<span>Export Bindings</span>')).toBe(true);
    expect(RETIRED[9][0].test('`Proceed PO (${n})`')).toBe(true);
    expect(RETIRED[10][0].test("variantKeyLabel(k, '(unclassified)')")).toBe(true);
  });

  it('no engine screen uses a retired form', () => {
    const wrong = files.flatMap(([rel, text]) => RETIRED.filter(([re]) => re.test(text)).map(([, use]) => `${rel}: say "${use}"`));
    expect(wrong).toEqual([]);
  });
});
