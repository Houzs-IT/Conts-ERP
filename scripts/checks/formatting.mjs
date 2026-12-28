// Dates, times, money and counts are formatted only in src/lib/format.ts, so every screen prints
// "16/09/2026", "14:06", "RM 1,250.00" and "4,290" the same way (never "16 Sep 2026", never 2:06 pm, never RM1250).
// Day-first numeric dates on both sides are YH's rule (11 Nov 2026), replacing year-first (3 Nov 2026).
import { runCheck, runIfMain, srcFiles, stripComments, lineHits } from './_lib.mjs';

/* A field NAMED like a date (…Date, …_date, …On, …_on, date, asOf) put on screen as it is stored reads 2026-09-16 beside a
   16/09/2026 one screen over (card W-D, 26 Dec 2026: "dates read dd/mm/yyyy on every screen; ISO only in exports").
   A regex cannot see what a value holds: a date kept under another name passes. The engine's twin of these shapes is
   engine/frontend/src/lib/money-display-guard.test.ts. */
const DATE_FIELD = String.raw`(?:[A-Za-z_$][\w$]*(?:Date|_date|On|_on)|date|asOf|as_of)`;
const DATE_PATH = String.raw`[A-Za-z_$][\w$]*(?:\??\.[A-Za-z_$][\w$]*)*\??\.${DATE_FIELD}`;
const OR_TEXT = String.raw`(?:\s*(?:\?\?|\|\|)\s*(?:'[^']*'|"[^"]*"))?`;
const STORED_DATE = 'a stored date shown as it is stored (2026-09-16): wrap it in date() from src/lib/format.ts';

const PATTERNS = [
  { re: /\.toLocale(?:Date|Time)?String\s*\(/, msg: 'toLocale*String: use date() / time() / dateTime() / count() / rm() from src/lib/format.ts' },
  { re: /\bIntl\.(?:DateTimeFormat|NumberFormat|RelativeTimeFormat)\b/, msg: 'Intl formatter: use src/lib/format.ts' },
  { re: /\bRM\s?(?:\$\{|\{)/, msg: 'hand-built "RM" amount: use rm() / rmShort() / <MoneyText>' },
  { re: /['"`]RM ['"`]\s*\+/, msg: 'hand-built "RM" amount: use rm() / rmShort() / <MoneyText>' },
  { re: /\$\{[^}]+\} \$\{MONTHS\[/, msg: 'hand-built day-and-month-name date: use date() / dateShort() from src/lib/format.ts (16/09/2026, 16/09)' },
  /* W7-13: the Calendar's range read "24/12 – 22/01 2026 2027", the years tacked on after two short dates. */
  { re: /\bdateShort\([^)]*\)[^;]*\byear\(/, msg: 'a year glued onto a day and month: use date() (16/09/2026) or dateRange()' },
  /* The Calendar's selection label split dateShort() on a space, a shape it lost with month names: "24/12–26/12 undefined". */
  { re: /\b(?:date|dateShort|dateTime|dateLong|dateRange)\([^)]*\)\.split\(/, msg: 'a formatted date taken apart: format the part you need' },
  { re: new RegExp(String.raw`(?<![$=\w])\{\s*${DATE_PATH}${OR_TEXT}\s*\}`), msg: STORED_DATE },
  { re: new RegExp(String.raw`render:\s*\(?\s*[\w$]+\s*\)?\s*=>\s*${DATE_PATH}${OR_TEXT}\s*[,}]`), msg: STORED_DATE },
  { re: /(?<![$\w])\{\s*[\w$.?!]+\.slice\(0,\s*10\)\s*\}/, msg: 'a timestamp cut to its ISO day on screen: use date()' },
  { re: new RegExp(String.raw`\b(?:on|since|until|at|dated|due|billed|[Rr]eported|of)\s+\$\{\s*${DATE_PATH}\s*\}|\(\$\{\s*(?:${DATE_PATH}|from|to)\s*\}\)`), msg: STORED_DATE },
  { re: new RegExp(String.raw`\[\s*(?:'[A-Z][^']*'|"[A-Z][^"]*")\s*,\s*${DATE_PATH}${OR_TEXT}\s*\]`), msg: STORED_DATE },
  { re: /\/\s*100\)\s*\.toFixed\([01]\)/, msg: 'a sen amount with fewer than two decimals: use rm()' },
];

export const allow = {
  'src/lib/format.ts': 'The one place formatting lives.',
  'src/lib/statementPdf.ts': 'Runs under node --test, which cannot import format.ts without an extension; same rule as amount().',
};

export const def = {
  name: 'formatting',
  rule: 'dates, times, money and counts go through src/lib/format.ts',
  files: () => srcFiles(),
  allow,
  scan: (text) => lineHits(stripComments(text), PATTERNS),
  selfTest: {
    bad: [
      { path: 'src/pages/X.tsx', text: "const d = new Date(x).toLocaleDateString('en-MY', { month: 'short' });" },
      { path: 'src/pages/Y.tsx', text: 'const s = `now RM ${Math.round(p / 100)}`;' },
      { path: 'src/pages/Z.tsx', text: '<span>{n.toLocaleString()}</span>' },
      { path: 'src/pages/W.tsx', text: 'const d = `${day} ${MONTHS[m]} ${y}`;' },
      { path: 'src/pages/V.tsx', text: "return `${dateShort(first)} – ${dateShort(last)}${year(first) !== year(last) ? ` ${year(first)}` : ''}`;" },
      { path: 'src/pages/U.tsx', text: "const [da, ma] = dateShort(a).split(' ');" },
      { path: 'src/pages/T.tsx', text: '<td>{r.checkInDate}</td>' },
      { path: 'src/pages/S.tsx', text: "{ key: 'on', label: 'Paid on', render: r => r.paidOn ?? '—', value: r => r.paidOn }," },
      { path: 'src/pages/R.tsx', text: '<span>typed on {x.typedAt.slice(0, 10)}</span>' },
      { path: 'src/pages/Q.tsx', text: 'const s = `Started on ${f.startsOn}`;' },
      { path: 'src/pages/P.tsx', text: "const facts = [['Date', r.spendDate], ['Unit', u]];" },
      { path: 'src/pages/O.tsx', text: 'const k = `${(totalSen / 100).toFixed(1)}k`;' },
    ],
    good: [
      { path: 'src/pages/X.tsx', text: "import { date, rm } from '../lib/format';\nconst s = `${date(iso)} ${rm(sen)}`; // toLocaleDateString( in a comment is fine" },
      { path: 'src/pages/Y.tsx', text: "<td>{date(r.checkInDate)}</td>\n<DateField value={d.startsOn} onChange={v => set({ startsOn: v })} />\nconst day = `${iso.slice(0, 10)}T00:00:00Z`;\nqc.invalidateQueries({ queryKey: ['day', v.date] });" },
      { path: 'src/pages/Z.tsx', text: "const label = first === last ? date(first) : `${date(first)} – ${date(last)}`;" },
    ],
  },
};

runIfMain(import.meta.url, def);
void runCheck;
