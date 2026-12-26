/* PLAIN WORDS ON THE BOOKS SCREENS (experience lift, card W-B, 26 Dec 2026).
 *
 * The walkers found words a manager cannot read on the bank and report screens: "Settlement in transit (by
 * acquirer)", a setup page that told The Conts to "switch companies in the top bar" (there is no switcher) with a
 * 2990 example and "Headings, never positions", a balance sheet headed "On the chart's own tree" with level
 * buttons "L1 L2 L3" and a bottom line "BALANCED". docs/vocabulary/rename-map.csv records the pairs; this test keeps
 * the retired forms off the engine's screens. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

const RETIRED: ReadonlyArray<readonly [pattern: RegExp, use: string]> = [
  [/Settlement in transit \(by acquirer\)/, 'Card money not paid in yet'],
  [/switch companies in the top bar for the other one|Headings, never positions|Maybank M → 2990/, 'plain setup words'],
  [/[Oo]n the chart's own tree|chart\\'s own tree/, 'Accounts / on the chart of accounts'],
  [/'BALANCED'|'OUT OF BALANCE'/, 'Total liabilities and equity (balanced) / Out of balance by'],
  [/>L\{n\}</, 'Level n'],
];

const sources = (dir = SRC): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});
const stripComments = (s: string): string => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

describe('plain words on the books screens', () => {
  const files = sources().map((abs) => [relative(SRC, abs).replace(/\\/g, '/'), stripComments(readFileSync(abs, 'utf8'))] as const);

  it('read the real tree, and the patterns fire on what they retire', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(RETIRED[3][0].test("t.checkSen === 0 ? 'BALANCED' : 'OUT OF BALANCE'")).toBe(true);
    expect(RETIRED[4][0].test('onClick={() => onLevel(n)}>L{n}</button>')).toBe(true);
  });

  it('no engine screen uses a retired form', () => {
    const wrong = files.flatMap(([rel, text]) => RETIRED.filter(([re]) => re.test(text)).map(([, use]) => `${rel}: say "${use}"`));
    expect(wrong).toEqual([]);
  });
});
