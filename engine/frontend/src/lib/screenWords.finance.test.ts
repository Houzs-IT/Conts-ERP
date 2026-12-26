/* ONE NAME PER THING ON THE FINANCE SCREENS (experience lift, card W-B, 26 Dec 2026).
 *
 * The walkers found bookkeeper shorthand and several names for one thing: a page titled "Accounting · AP Aging"
 * under the menu "Creditor ageing", a voucher form with "Paid From (Credit)", "Account (Debit)", "PV #" and
 * "Scan bill (OCR)", a supplier picker "Apply to PI" with a prepay that "hangs on this supplier until knocked off",
 * credit note chips "CN DN SCN", "Not bound" item groups, and two verbs for paying a commission.
 * docs/vocabulary/rename-map.csv records each pair; this test keeps the retired forms off the engine's screens. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ACCOUNTING_TAB_TITLES } from '../pages/scm-v2/accounting-tabs';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

const RETIRED: ReadonlyArray<readonly [pattern: RegExp, use: string]> = [
  [/\((?:Credit|Debit|OCR)\)|Account \((?:credit|debit)\)/, 'no (Credit) / (Debit) / (OCR) in a label'],
  [/>\s*PV #\s*</, 'Voucher no.'],
  [/>\s*Apply to PI\s*</, 'Bills to pay'],
  [/hangs on this supplier|post to the GL/, 'plain words'],
  [/Books Dr each line/, 'This puts the bill on the books'],
  [/`Accounting · \$\{/, 'the menu label as the title'],
  [/All \{side === 'ar' \? 'customer' : 'supplier'\} controls/, 'All customer / supplier accounts'],
  [/groups bound<|>Not bound<|>Bound</, 'Accounts set / Not set'],
  [/Mark ticked as paid/, 'Record payment'],
  [/cancelled by contra|title="Credit & debit notes"/, 'Credit / debit notes, plain words'],
];

const sources = (dir = SRC): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});
const stripComments = (s: string): string => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');

/* The Conts finance menu (src/lib/scmEngine.ts) names these Accounting tabs; the page title is the same words. */
const MENU_LABEL: Readonly<Record<string, string>> = {
  je: 'Journal entries', gl: 'General ledger', tb: 'Trial balance', bs: 'Balance sheet',
  ar: 'Debtor ageing', ap: 'Creditor ageing', coa: 'Chart of accounts', groups: 'Item group accounts',
};

describe('one name per thing on the finance screens', () => {
  const files = sources().map((abs) => [relative(SRC, abs).replace(/\\/g, '/'), stripComments(readFileSync(abs, 'utf8'))] as const);

  it('read the real tree, and the patterns fire on what they retire', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(RETIRED[0][0].test('Paid From (Credit) *')).toBe(true);
    expect(RETIRED[0][0].test("'Scan bill (OCR)'")).toBe(true);
    expect(RETIRED[2][0].test('<h2 className={styles.cardTitle}>Apply to PI</h2>')).toBe(true);
  });

  it('no engine screen uses a retired form', () => {
    const wrong = files.flatMap(([rel, text]) => RETIRED.filter(([re]) => re.test(text)).map(([, use]) => `${rel}: say "${use}"`));
    expect(wrong).toEqual([]);
  });

  it('an Accounting tab in the Conts menu is titled with its menu label', () => {
    for (const [tab, label] of Object.entries(MENU_LABEL)) {
      expect(ACCOUNTING_TAB_TITLES[tab as keyof typeof ACCOUNTING_TAB_TITLES]).toBe(label);
    }
  });
});
