// Writes functions/_lib/mcpDeleteScanData.ts: every write route under functions/api whose handler, or a helper
// it calls (the same file and relative imports, 3 levels deep), deletes rows: a DELETE FROM, or a soft delete (an
// UPDATE that sets deleted_at / is_deleted / archived / archived_at / trashed / is_hidden). The AI Connector never
// deletes anything (owner rule, 15 Dec 2026): functions/_lib/mcpCatalog.ts makes every route listed here never,
// unless functions/_lib/mcpWriteOverrides.ts names the tables it may clear, with the reason (the record's own child
// lines inside a whole-record edit, or an internal recompute). An HTTP DELETE, or a route whose address says delete,
// remove, destroy, purge, trash, hide or archive, is never by the rule itself and is not listed here.
//
//   node scripts/gen-mcp-delete-scan.mjs           rewrite the file
//   node scripts/gen-mcp-delete-scan.mjs --check   exit 1 when the file is stale (npm run check, CI)
//
// Same approach as Houzs-IT/hookka-erp-testing scripts/gen-mcp-write-catalog.mjs (deletesIn).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from './gen-api-routes.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const FUNCTIONS = path.join(ROOT, 'functions');
const OUT = path.join(FUNCTIONS, '_lib', 'mcpDeleteScanData.ts');

/** A declaration that starts a named function: `function x`, `const x = (...) =>`, `const x: T = async (...) =>`. */
const DECL = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*(?::[^=\n]+)?=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*(?::[^=\n]+)?=>/gm;
/** Where a top-level statement starts (the end of the one before it). */
const TOP = /^(?:export |function |async |const |let |var |type |interface |class |enum )/gm;

/** Comments are not code: a DELETE FROM in a comment deletes nothing. */
export const stripComments = t => t.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:"'`\\])\/\/.*$/gm, '$1');
const DEL_SQL = /\bDELETE\s+FROM\s+["`]?(\w+)/gi;
/** DELETE FROM ${table}: the table is chosen at run time, so it counts as "(dynamic)". */
const DEL_DYN = /\bDELETE\s+FROM\s+["`]?\$\{/i;
/** A soft delete: an UPDATE ... SET that marks the row deleted, archived, trashed or hidden. */
const SOFT_DEL = /\bSET\b[^;`]{0,300}?\b(deleted_?at|is_?deleted|archived|archived_?at|is_?archived|trashed|trashed_?at|is_?hidden|hidden_?at)\s*=/i;
/** A status set to a removing word, in SQL (status = 'archived') or a JS object ({ status: 'deleted' }). */
const SOFT_STATUS = /\b(?:status|state)["`]?\s*[=:]\s*['"`](archived|deleted|trashed|hidden|removed|purged)['"`]/i;
/** A stored file or key removed from R2 or KV: env.MEDIA.delete(...), env.X?.delete(...), bucket.delete(...). */
const STORE_DEL = /\benv\.[A-Z][A-Z0-9_]*\??\.delete\s*\(|\b\w*(?:bucket|Bucket|BUCKET|kv|KV|r2|R2)\w*\??\.delete\s*\(/;
const INS_SQL = /\b(?:INSERT\s+(?:OR\s+\w+\s+)?INTO|REPLACE\s+INTO)\s+["`]?(\w+)/gi;
/** Pure caches that mirror other data, not records anyone keeps: clearing them is never a delete. */
const DERIVED_TABLE = /(_snapshot|_cache|_presence|_replying|_mirror_log)$/;

const fnCache = new Map();
function functionsOf(file) {
  if (fnCache.has(file)) return fnCache.get(file);
  const out = { fns: new Map(), imports: new Map(), src: '' };
  fnCache.set(file, out);
  if (!fs.existsSync(file)) return out;
  const src = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  out.src = src;
  const tops = [...src.matchAll(TOP)].map(m => m.index);
  for (const m of src.matchAll(DECL)) {
    const end = tops.find(t => t > m.index) ?? src.length;
    out.fns.set(m[1] ?? m[2], src.slice(m.index, end));
  }
  for (const m of src.matchAll(/^import\s+(?!type\s)([^;]+?)\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/gm)) {
    const base = path.join(path.dirname(file), m[2].replace(/\.(ts|js)$/, ''));
    const target = [`${base}.ts`, path.join(base, 'index.ts')].find(x => fs.existsSync(x));
    if (!target) continue;
    const named = m[1].match(/\{([^}]*)\}/);
    for (const part of named ? named[1].split(',') : []) {
      const [orig, alias] = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/);
      if (orig) out.imports.set((alias ?? orig).trim(), { file: target, name: orig.trim() });
    }
  }
  return out;
}

/** The text of one exported handler (export const onRequestX / export async function onRequestX). */
function handlerText(file, name) {
  const { src } = functionsOf(file);
  const m = new RegExp(`^export\\s+(?:const|async\\s+function|function)\\s+${name}\\b`, 'm').exec(src);
  if (!m) return '';
  const tops = [...src.matchAll(TOP)].map(x => x.index);
  const end = tops.find(t => t > m.index) ?? src.length;
  return src.slice(m.index, end);
}

/** Tables the handler (and what it calls) deletes from and inserts into; soft = it soft-deletes; via = the helpers
 *  where a delete was found. */
export function deletesIn(text, file) {
  const del = new Set();
  const ins = new Set();
  const via = new Set();
  let soft = false;
  const seen = new Set();
  const walk = (t0, f, where, depth) => {
    const t = stripComments(t0);
    let found = false;
    for (const m of t.matchAll(DEL_SQL)) if (!DERIVED_TABLE.test(m[1].toLowerCase())) { del.add(m[1].toLowerCase()); found = true; }
    if (DEL_DYN.test(t)) { del.add('(dynamic)'); found = true; }
    for (const m of t.matchAll(INS_SQL)) ins.add(m[1].toLowerCase());
    if (SOFT_DEL.test(t)) { soft = true; found = true; }
    if (SOFT_STATUS.test(t)) { soft = true; found = true; }
    if (STORE_DEL.test(t)) { del.add('(stored file)'); found = true; }
    if (found && depth > 0) via.add(where);
    if (depth >= 3) return;
    const mod = functionsOf(f);
    for (const m of t.matchAll(/\b(\w+)\s*(?:<[^<>()]*>)?\(/g)) {
      const name = m[1];
      let target = null;
      if (mod.fns.has(name)) target = { file: f, name };
      else if (mod.imports.has(name)) target = mod.imports.get(name);
      if (!target) continue;
      const key = `${target.file}#${target.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const body = functionsOf(target.file).fns.get(target.name);
      if (body) walk(body, target.file, `${path.relative(FUNCTIONS, target.file).split(path.sep).join('/')}#${target.name}`, depth + 1);
    }
  };
  walk(text, file, '', 0);
  return { tables: [...del].sort(), inserts: [...ins].filter(x => del.has(x)).sort(), soft, via: [...via].sort() };
}

/** Every write route (not an HTTP DELETE: that is never by the rule) whose handler deletes rows. */
export function scan() {
  const out = {};
  for (const w of build().writes) {
    if (w.method === 'DELETE') continue;
    const file = path.join(FUNCTIONS, w.file);
    const text = handlerText(file, w.handler);
    if (!text) continue;
    const d = deletesIn(text, file);
    if (!d.tables.length && !d.soft) continue;
    out[`${w.method} ${w.path}`] = { file: w.file, ...d };
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export function render(found) {
  return [
    '// GENERATED by scripts/gen-mcp-delete-scan.mjs. Do not edit: run `node scripts/gen-mcp-delete-scan.mjs`.',
    '// Every write route whose handler, or a helper it calls, deletes rows (DELETE FROM, or a soft delete). The AI',
    '// Connector never runs one of these (mcpCatalog.ts), unless mcpWriteOverrides.ts names the tables, with the reason.',
    'export interface DeleteScan { readonly file: string; readonly tables: readonly string[]; readonly inserts: readonly string[]; readonly soft: boolean; readonly via: readonly string[] }',
    'export const DELETE_SCAN: Readonly<Record<string, DeleteScan>> = {',
    ...Object.entries(found).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v).replace(/"(\w+)":/g, '$1: ')},`),
    '};',
    '',
  ].join('\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = scan();
  const text = render(found);
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') : '';
  if (process.argv.includes('--check')) {
    if (current !== text) { console.error('functions/_lib/mcpDeleteScanData.ts is stale: run `node scripts/gen-mcp-delete-scan.mjs` and commit it.'); process.exit(1); }
    console.log(`mcpDeleteScanData.ts is current (${Object.keys(found).length} write routes that delete rows).`);
  } else {
    if (current !== text) fs.writeFileSync(OUT, text);
    console.log(`mcpDeleteScanData.ts: ${Object.keys(found).length} write routes that delete rows.`);
  }
}
