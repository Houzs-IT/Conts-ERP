// ----------------------------------------------------------------------------
// Every money amount on screen reads the way AutoCount prints it: ringgit, two
// decimals, thousands separators — "RM 15,000.00" (owner 2026-09-15: 「全部amount
// 需要跟Autocount 的一样」).
//
// The shared formatters already do that (vendor/shared/format.ts fmtSen /
// fmtMoneySen for sen, lib/utils.ts formatCurrency for a ringgit number). What
// drifted were page-local copies: a whole-ringgit "RM 1,235", a "RM 15.0K"
// abbreviation, a `(sen / 100).toFixed(2)` with no separators, and — the export
// bug that started this — a sen integer written out as it is stored. This file
// scans the source for those SHAPES, so a new page-local copy fails here instead
// of reaching the owner. docs/bugs/0926-money-on-some-screens-read-as-whole-ringgit-as-rm-15-0k-or-w.md.
// ----------------------------------------------------------------------------
import { describe, expect, test } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { formatCurrency } from './utils';

const ROOT = 'src';

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.|\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const files = walk(ROOT);

type Shape = { name: string; rx: RegExp };

/* Each shape is money-specific on its own line: it names sen, `/ 100`, or the
   RM/MYR prefix. A bare `maximumFractionDigits: 0` is a quantity formatter and
   is not matched. */
const SHAPES: Shape[] = [
  {
    name: 'a sen amount formatted to whole ringgit (0 decimals)',
    rx: /\/\s*100\)?\s*\.toLocaleString\([^)]*maximumFractionDigits:\s*0\b|\/\s*100\)\.toFixed\(0\)|(RM|MYR) \$\{Math\.round\([^`]*\)\.toLocaleString\(\)|(RM|MYR) \$\{[\w.]+\.toFixed\(0\)\}/,
  },
  {
    name: 'a money amount abbreviated to thousands/millions ("RM 15.0K")',
    rx: /(RM|MYR) \$\{[^`]*\/\s*1_?000[^`]*\}[kKM]`|^\s*\}\)\}[kKM]`/,
  },
  {
    name: 'a sen amount divided by 100 and printed with toFixed(2) — no thousands separator',
    rx: /(RM|MYR) ?(\$\{|\{)\s*\(\s*((Math\.abs|Number)\()?[\w.?!]+\)?\s*\/\s*100\)\.toFixed\(2\)/,
  },
  {
    name: 'a ringgit number printed with toFixed(2) behind an RM prefix — no thousands separator',
    rx: /(RM|MYR) ?(\$\{|\{)\s*\(?[\w.?!]+( \?\? 0)?\)?\.toFixed\(2\)\}/,
  },
  {
    name: 'a ringgit number printed with toLocaleString and no decimals behind an RM prefix',
    rx: /(RM|MYR) ?\{\s*\([^{}]*\)\.toLocaleString\('en-MY'\)\s*\}/,
  },
  {
    name: 'a raw *_sen value rendered as a JSX child (shows 1500000 for RM 15,000.00)',
    rx: />\s*\{\s*[\w.?!]+(_sen|Sen)\s*\}|\{\s*[\w.?!]+(_sen|Sen)\s*\}\s*</,
  },
  {
    /* W1-32: My commission printed "Comm RM 5.5" and "Own RM 425" from a formatter with a maximum but no minimum. */
    name: 'a money amount that drops its cents (a maximum number of decimals with no minimum of 2)',
    rx: /^(?=.*maximumFractionDigits:\s*[0-2]\b)(?=.*(?:\/\s*100\b|\bRM\b|\bMYR\b))(?!.*minimumFractionDigits:\s*2\b)(?!.*%)/,
  },
  {
    name: 'a money amount printed with one decimal',
    rx: /(RM|MYR) ?(\$\{|\{)[^}]*\.toFixed\(1\)|[\w.]*(_sen|Sen)\b[^;]*\/\s*100\)?\s*\.toFixed\(1\)/,
  },
];

/* Planted lines each new shape must catch, and honest lines it must leave alone, so a regex that matches nothing
   cannot pass the scan above. */
const MONEY_SELF_TEST: Array<{ shape: number; bad: string; good: string }> = [
  { shape: 6, bad: 'const rm0 = (sen: number) => new Intl.NumberFormat("en-MY", { maximumFractionDigits: 2 }).format(sen / 100);', good: 'const pct = `${(bp / 100).toLocaleString("en-MY", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;' },
  { shape: 6, bad: "`+RM${(sen / 100).toLocaleString('en-MY', { maximumFractionDigits: 2 })} incl.`", good: 'const rm = (sen: number) => new Intl.NumberFormat("en-MY", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(sen / 100);' },
  { shape: 7, bad: 'const s = `RM ${(totalSen / 100).toFixed(1)}`;', good: 'const pct = `${(bp / 100).toFixed(1)}%`;' },
];

describe('money on screen reads like AutoCount', () => {
  test('the scan sees the source tree — a matcher that reads nothing must not pass', () => {
    expect(files.length).toBeGreaterThan(500);
    expect(files.some((f) => f.endsWith('format.ts'))).toBe(true);
  });

  test.each(SHAPES)('no page formats money as: $name', ({ rx }) => {
    const hits: string[] = [];
    for (const f of files) {
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (rx.test(line)) hits.push(`${f.replace(/\\/g, '/')}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  test.each(MONEY_SELF_TEST)('shape $shape catches its planted line and passes an honest one', ({ shape, bad, good }) => {
    expect(SHAPES[shape]!.rx.test(bad)).toBe(true);
    expect(SHAPES[shape]!.rx.test(good)).toBe(false);
  });

  test('formatCurrency never abbreviates — a large amount reads in full', () => {
    expect(formatCurrency(15000)).toBe('RM 15,000.00');
    expect(formatCurrency(2_345_678.9)).toBe('RM 2,345,678.90');
    expect(formatCurrency(-1234.5)).toBe('RM -1,234.50');
  });
});

// ----------------------------------------------------------------------------
// Every date a person reads is 16/08/2026 (owner, 26 Dec 2026, card W-D: "dates read dd/mm/yyyy on every screen; ISO
// only in exports"). A stored day printed as it is reads 2026-08-16 beside a 16/08/2026 one screen over (W1-32, W5-14,
// W5-30, W6-1). These shapes put a field NAMED like a date (…Date, …_date, …On, …_on, date, asOf) on screen without
// fmtDate. A regex cannot tell what a value holds, so a date kept under another name is not seen, and a field that is
// named like a date but is not one is allowed below with its reason.
// ----------------------------------------------------------------------------
const DATE_FIELD = String.raw`(?:[A-Za-z_$][\w$]*(?:Date|_date|On|_on)|date|asOf|as_of)`;
const DATE_PATH = String.raw`[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\??\.${DATE_FIELD}`;
const OR_TEXT = String.raw`(?:\s*(?:\?\?|\|\|)\s*(?:'[^']*'|"[^"]*"))?`;

const DATE_SHAPES: Shape[] = [
  /* Not after `$` (a template), `=` (a prop such as an input's value, which stays ISO) or a word character. */
  { name: 'a stored date rendered as a JSX child', rx: new RegExp(String.raw`(?<![$=\w])\{\s*${DATE_PATH}${OR_TEXT}\s*\}`) },
  { name: "a column whose render returns the stored date", rx: new RegExp(String.raw`render:\s*\(?\s*[\w$]+\s*\)?\s*=>\s*${DATE_PATH}${OR_TEXT}\s*[,}]`) },
  { name: 'a timestamp cut to its ISO day on screen', rx: /(?<![$\w])\{\s*[\w$.?!]+\.slice\(0,\s*10\)\s*\}/ },
  { name: 'a stored date inside a sentence', rx: new RegExp(String.raw`\b(?:on|since|until|at|dated|due|billed|[Rr]eported|of)\s+\$\{\s*${DATE_PATH}\s*\}|\(\$\{\s*(?:${DATE_PATH}|from|to)\s*\}\)`) },
  { name: 'a stored date as the value of a label and value pair', rx: new RegExp(String.raw`\[\s*(?:'[A-Z][^']*'|"[A-Z][^"]*")\s*,\s*${DATE_PATH}${OR_TEXT}\s*\]`) },
];

/* Each entry: a file, a piece of the line, and why that line may stay. Not failed when it no longer matches: other
   lanes edit these files, and a stale entry must not fail somebody else's branch. */
const DATE_ALLOWED: Array<{ file: string; line: string; why: string }> = [
  { file: 'src/conts/DepartmentSpend.tsx', line: '{r.date}', why: "card W-C rewrites this page's dates with its period sentence (coordinator, 26 Dec 2026)" },
  { file: 'src/conts/irQuote.ts', line: 'q.quoteDate', why: "writes the sales order's stored note, not a screen; PR #2051 is changing this file" },
  { file: 'src/pages/scm-v2/Trips.tsx', line: 'timeCounts.awaitingDate', why: 'a count of orders waiting for a date, not a date' },
];

const DATE_SELF_TEST: Array<{ shape: number; bad: string; good: string }> = [
  { shape: 0, bad: '<td style={cell}>{p.paidOn}</td>', good: '<td style={cell}>{fmtDate(p.paidOn)}</td>' },
  { shape: 0, bad: "<span>{row.so_date ?? '—'}</span>", good: '<DateField value={form.poDate} onChange={set} />' },
  { shape: 1, bad: '{ key: "date", label: "SO date", render: (r) => r.soDate ?? "—", getValue: (r) => r.soDate ?? "" },', good: '{ key: "date", label: "SO date", render: (r) => fmtDate(r.soDate), getValue: (r) => r.soDate ?? "" },' },
  { shape: 2, bad: '<span>typed on {current.typedAt.slice(0, 10)}</span>', good: 'const day = `${iso.slice(0, 10)}T00:00:00Z`;' },
  { shape: 3, bad: '<Figure label={`Brought forward (${from})`} />', good: '<Figure label={`Brought forward (${fmtDate(from)})`} />' },
  { shape: 3, bad: 'const s = `Started on ${f.openingOn}`;', good: 'const s = `Started on ${fmtDate(f.openingOn)}`;' },
  { shape: 4, bad: 'const facts = [["Date", r.spendDate], ["Unit", r.unitLabel]];', good: "qc.invalidateQueries({ queryKey: ['daily-close', v.date] });" },
];

describe('dates on screen read 16/08/2026', () => {
  test.each(DATE_SELF_TEST)('shape $shape catches its planted line and passes an honest one', ({ shape, bad, good }) => {
    expect(DATE_SHAPES[shape]!.rx.test(bad)).toBe(true);
    expect(DATE_SHAPES[shape]!.rx.test(good)).toBe(false);
  });

  test.each(DATE_SHAPES)('no page shows $name', ({ rx }) => {
    const hits: string[] = [];
    for (const f of files) {
      const rel = f.replace(/\\/g, '/');
      const lines = readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (!rx.test(line)) return;
        if (DATE_ALLOWED.some((a) => rel === a.file && line.includes(a.line))) return;
        hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 140)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  test('every allowance carries its reason', () => {
    for (const a of DATE_ALLOWED) expect(a.why.length).toBeGreaterThan(20);
  });
});
