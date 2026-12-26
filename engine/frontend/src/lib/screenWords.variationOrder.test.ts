/* ONE NAME FOR A VARIATION ORDER (experience lift, card W-B, walk ref W1-12, 26 Dec 2026).
 *
 * The walker found three names for one thing: the menu and page said "VO", the list's Type said "Amendment", the
 * sales order's section said "Amendments", and the drawer listed "Bound POs" and a "Requesting" column on a variation
 * order that was already approved. It is a Variation order (VO where space is tight: tabs and columns), its purchase
 * orders are "Purchase orders", and a changed line reads Was / New. docs/vocabulary/rename-map.csv records the pairs;
 * this test keeps the retired words off the engine's screens. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/* Each retired form as it appeared in the source, and the word that replaced it. */
const RETIRED: ReadonlyArray<readonly [pattern: RegExp, use: string]> = [
  [/["'`]Bound POs["'`]/, 'Purchase orders'],
  [/kindLabel:\s*["'`]Amendment["'`]/, 'Variation order'],
  [/["'`]Amendments(?: · \$\{[^}]*\})?["'`]/, 'Variation orders'],
  [/(?:title|subtitle)=["']VO["']/, 'Variation order(s)'],
  [/label:\s*["']VO["'],\s*(?:to|icon)/, 'Variation orders (menu and breadcrumb)'],
  [/>\s*Requesting\s*</, 'New'],
];

const sources = (dir = SRC): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});
const stripComments = (s: string): string => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

describe('one name for a variation order', () => {
  const files = sources().map((abs) => [relative(SRC, abs).replace(/\\/g, '/'), stripComments(readFileSync(abs, 'utf8'))] as const);

  it('read the real tree, and each pattern fires on the form it retires', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(RETIRED[0][0].test('{ k: "Bound POs", v }')).toBe(true);
    expect(RETIRED[1][0].test("kindLabel: 'Amendment',")).toBe(true);
    expect(RETIRED[2][0].test('`Amendments · ${rows.length}`')).toBe(true);
    expect(RETIRED[3][0].test('title="VO"')).toBe(true);
    expect(RETIRED[4][0].test('{ label: "VO", to: "/scm/amendments" }')).toBe(true);
    expect(RETIRED[5][0].test('<div className="fld-l">Requesting</div>')).toBe(true);
  });

  /* A PO amendment can still be waiting for its approver (an issued PO's change needs approval), so its card's
     "Requesting" column is right there; only a variation order applies at once. */
  const PO_AMENDMENT_CARD = 'pages/scm-v2/po-amendment-diff-card.tsx';

  it('no engine screen uses a retired name for it', () => {
    const wrong = files.flatMap(([rel, text]) => RETIRED
      .filter(([re, use]) => re.test(text) && !(rel === PO_AMENDMENT_CARD && use === 'New'))
      .map(([, use]) => `${rel}: say "${use}"`));
    expect(wrong).toEqual([]);
  });

  it('the PO amendment card still holds the one exemption, so it cannot rot', () => {
    expect(files.find(([rel]) => rel === PO_AMENDMENT_CARD)?.[1]).toMatch(RETIRED[5][0]);
  });
});
