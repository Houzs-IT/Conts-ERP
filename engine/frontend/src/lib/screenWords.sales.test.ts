/* ONE NAME PER THING ON THE SALES SCREENS (experience lift, card W-B, 26 Dec 2026).
 *
 * The walkers found one thing under several names across the sales family: the customer was "Owner Name",
 * "Customer" and "Debtor Name"; the salesperson "Agent" and "Salesperson"; a document number "Doc. No.", "Doc No"
 * and "SI No.". docs/vocabulary/rename-map.csv records each pair; this test keeps the retired spelling off the
 * screen labels of the engine.
 *
 * AutoCount's own captions stay in the export files on purpose (PR #1986): a column shows the house word and keeps
 * AutoCount's caption as its `exportLabel`, so the files the accountant imports do not change. Those caption files
 * are the allowlist below, each with its reason, and an entry that no longer holds the word fails. */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');

/* A retired spelling as a screen label: a quoted string that is the whole label. */
const RETIRED: ReadonlyArray<readonly [word: string, use: string]> = [
  ['Owner Name', 'Customer'],
  ['SI No.', 'Doc. No.'],
  ['Project Code', 'Project ID'],
  ['Disc', 'Discount'],
  ['Agent', 'Salesperson'],
  ['Debtor Code', 'Customer Code'],
];

const ALLOWED = new Map<string, string>([
  ['vendor/scm/lib/so-line-export-columns.ts', "AutoCount's sales order captions (Agent, Debtor Code) for the exported file."],
  ['vendor/scm/lib/return-line-export-columns.ts', "AutoCount's return captions (Agent, Debtor Code) for the exported file."],
  ['vendor/scm/lib/do-line-export-columns.ts', "AutoCount's delivery order captions (Debtor Code) for the exported file."],
  ['vendor/scm/lib/si-list-export.ts', "AutoCount's sales invoice captions (Debtor Code) for the exported file."],
  ['vendor/scm/lib/grn-list-export.ts', "AutoCount's goods receipt captions (Agent) for the exported file."],
  ['vendor/scm/lib/pi-list-export.ts', "AutoCount's purchase invoice captions (Agent) for the exported file."],
  ['vendor/scm/lib/sales-order-pdf.ts', "The printed sales order's label column (Agent); a words-only sweep does not re-lay a PDF."],
  ['pages/scm-v2/SalesInvoicesListV2.tsx', 'Keeps "SI No." as the exportLabel of the Doc. No. column, for the exported file.'],
  ['vendor/scm/lib/sales-invoice-pdf.ts', 'The printed invoice\'s narrow "Disc" column; a words-only sweep does not re-lay a PDF table.'],
]);

const sources = (dir = SRC): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = join(dir, e.name);
  if (e.isDirectory()) return e.name === 'node_modules' ? [] : sources(p);
  return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
});
const stripComments = (s: string): string => s
  .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  .replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');
const quoted = (word: string): RegExp => new RegExp(`["'\`]${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'\`]`);

describe('one name per thing on the sales screens', () => {
  const files = sources().map((abs) => [relative(SRC, abs).replace(/\\/g, '/'), stripComments(readFileSync(abs, 'utf8'))] as const);
  const found = files.flatMap(([rel, text]) => RETIRED
    .filter(([word]) => quoted(word).test(text))
    .map(([word, use]) => ({ rel, word, use })));

  it('read the real tree, and the matcher sees a planted label', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(quoted('Owner Name').test("{ label: 'Owner Name' }")).toBe(true);
    expect(quoted('Disc').test('label: "Discount"')).toBe(false);
  });

  it('no screen label uses a retired word, outside the reasoned allowlist', () => {
    const wrong = found.filter((f) => !ALLOWED.has(f.rel)).map((f) => `${f.rel}: "${f.word}" is "${f.use}" now`);
    expect(wrong).toEqual([]);
  });

  it('every allowlisted file still holds a retired word, so the list cannot rot', () => {
    const stale = [...ALLOWED.keys()].filter((rel) => !found.some((f) => f.rel === rel));
    expect(stale).toEqual([]);
  });
});
