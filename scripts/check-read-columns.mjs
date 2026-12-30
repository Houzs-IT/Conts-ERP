// Every table and column the engine's server names in a `.from('x').select('a, b')` exists in the database the
// migrations build. A read of a column nobody added answers an error every time: Merchant Recon came over from Houzs
// without its database part and never opened (30 Dec 2026), and no other check saw it, because the tests' fake database
// has whatever columns a test gives it.
//
//   CI_DB_URL=postgres://postgres@127.0.0.1:5432/ci node scripts/check-read-columns.mjs
//
// Reads whose table or columns are put together at run time are not checked.
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

const url = process.env.CI_DB_URL ?? '';
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) { console.error('Refusing: CI_DB_URL must point at localhost.'); process.exit(1); }
const ROOT = 'engine/backend/src';
/* Merchant Recon's database part, not in the database yet; take each out when its migration is in. */
const WAITING = new Set(['acc_company_settings.books_start_date', 'acc_company_settings.opening_stock', 'acc_company_settings.opening_locked_at',
  'acc_company_settings.opening_locked_by', 'table acc_previous_payment_records', 'acc_acquirers.so_names', 'acc_acquirer_config.so_names']);

const sql = postgres(url, { max: 1, onnotice: () => {} });
/* pg_attribute, not information_schema: that one leaves out materialized views. */
const rows = await sql`select n.nspname as schema, c.relname as name, a.attname as col from pg_attribute a
  join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in ('scm', 'public') and c.relkind in ('r', 'v', 'm', 'p') and a.attnum > 0 and not a.attisdropped`;
await sql.end();
const columns = new Map();
for (const r of rows) {
  const key = `${r.schema}.${r.name}`;
  if (!columns.has(key)) columns.set(key, new Set());
  columns.get(key).add(r.col);
}
const columnsOf = (table) => columns.get(`scm.${table}`) ?? columns.get(`public.${table}`);

/** 'a, b:c, d(e, f)' cut at the commas outside brackets. */
function parts(select) {
  const out = []; let depth = 0; let cur = '';
  for (const ch of select) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out.filter(Boolean);
}

function missing(table, select) {
  const known = columnsOf(table);
  if (!known) return [`table ${table}`];
  const out = [];
  for (const part of parts(select)) {
    const embedded = /^(?:\w+\s*:\s*)?(\w+)(?:!\w+)*\s*\(([\s\S]*)\)$/.exec(part);
    if (embedded) {
      if (columnsOf(embedded[1])) out.push(...missing(embedded[1], embedded[2])); // else a relation named by its key
      continue;
    }
    if (part === '*' || part.includes('(')) continue;
    const column = part.replace(/^\w+\s*:(?!:)\s*/, '').replace(/(->|::)[\s\S]*$/, '').trim();
    if (!known.has(column)) out.push(`${table}.${column}`);
  }
  return out;
}

const files = fs.readdirSync(ROOT, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && f.name.endsWith('.ts') && !/\.test\.ts$/.test(f.name))
  .map((f) => path.join(f.parentPath, f.name));
const READ = /\.from\(\s*(?:['"](\w+)['"]|([A-Za-z_]\w*))\s*\)\s*\.select\(\s*(?:(['"`])([\s\S]*?)\3|([A-Za-z_]\w*))/g;
let checked = 0;
const problems = [];
for (const file of files) {
  const text = fs.readFileSync(file, 'utf8');
  /** The value of a `const NAME = '…'` of this file. */
  const constant = (name) => new RegExp(`\\bconst ${name}\\b[^=\\n]*=\\s*(['"\`])([^'"\`]*)\\1\\s*(?:as const)?\\s*;`).exec(text)?.[2];
  for (const m of text.matchAll(READ)) {
    const table = m[1] ?? constant(m[2]);
    const select = m[4] ?? constant(m[5]);
    if (!table || select === undefined || select.includes('${')) continue;
    checked++;
    const line = text.slice(0, m.index).split('\n').length;
    for (const what of missing(table, select)) if (!WAITING.has(what)) problems.push(`${file.replace(/\\/g, '/')}:${line}  ${what}`);
  }
}
if (checked < 2000) { console.error(`Only ${checked} reads found: this check no longer recognises them.`); process.exit(1); }
if (problems.length > 0) {
  console.error(`${problems.length} reads name something the database does not have. Correct the name, or add it in migrations-pg:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log(`${checked} reads name only tables and columns the database has`);
