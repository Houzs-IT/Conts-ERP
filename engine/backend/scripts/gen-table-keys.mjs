// Writes the primary key of every table into the file completeReads sorts by, from the migration files.
//   node scripts/gen-table-keys.mjs          writes it
//   node scripts/gen-table-keys.mjs --check  fails when it is out of date
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
// The tree that is applied to production; its 0044 and 0045 create both schemas.
const SOURCES = ['migrations-pg'];
const OUT = 'engine/backend/src/db/table-keys.ts';
const SCHEMAS = ['public', 'scm'];
// A view has no primary key, so the columns that tell its rows apart are written here.
const VIEW_KEYS = {
  'scm.inventory_balances': 'item_code,variant_key,warehouse_id,company_id',
  'scm.mfg_sales_orders_with_payment_totals': 'doc_no',
  'scm.suppliers_with_derived_category': 'id',
  'scm.v_account_balances': 'account_code,company_id',
  'scm.v_ap_aging': 'kind,invoice_id',
  'scm.v_ar_aging': 'invoice_id',
  'scm.v_cogs_entries': 'id',
  'scm.v_do_outstanding': 'id',
  'scm.v_gl_entries': 'line_id',
  'scm.v_grn_outstanding': 'id',
  'scm.v_inventory_all_skus': 'item_code,warehouse_id,company_id',
  'scm.v_inventory_lots_open': 'id',
  'scm.v_inventory_product_totals': 'item_code,company_id',
  'scm.v_inventory_value': 'item_code,variant_key,warehouse_id,product_name,company_id',
  'scm.v_pi_outstanding': 'id',
  'scm.v_po_outstanding': 'id',
  'scm.v_po_outstanding_lines': 'po_item_id',
  'scm.v_pr_outstanding': 'id',
  'scm.v_si_outstanding': 'id',
  'scm.v_so_outstanding': 'doc_no',
  'scm.v_po_line_projects': 'po_item_id',
  'scm.v_production_line_projects': 'production_item_id',
  'scm.mv_ar_aging': 'company_id,module',
  'scm.production_holidays': 'holiday_date,state,name',
  'scm.production_workers': 'id',
  'scm.acc_acquirers': 'company_id,code',
  'public.conts_cleaning_jobs': 'id',
  'public.conts_maintenance_charges': 'source,id',
  'public.conts_units': 'id',
  'public.conts_booking_com_stays': 'id',
  'public.conts_departments': 'id',
  'public.conts_maintenance_jobs': 'id',
  'public.conts_staff': 'id',
  'public.conts_employee_bank': 'user_id,bank_account,bank_name',
  'public.conts_stay_income': 'channel,code,unit_id,account_code,sub_department_id,month',
  'public.conts_own_use_units': 'id',
  'public.conts_unit_contracts': 'id',
};

const q = (s) => s.replace(/"/g, '').trim().toLowerCase();
const NAME = '((?:"?\\w+"?\\.)?"?\\w+"?)';

/** Comments, strings and function bodies out: a CREATE TABLE inside one is not a table. */
export function plainSql(sql) {
  return sql.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\$(\w*)\$[\s\S]*?\$\1\$/g, "''").replace(/'(?:[^']|'')*'/g, "''");
}

/** "schema.table" -> key columns, read from the files in order. A bare name belongs to the first schema of the file's
 *  search_path, or to `schema`. */
export function keysOf(files, schema = 'public') {
  const keys = new Map();
  let here = schema;
  const full = (n) => { const p = q(n).split('.'); return p.length === 2 ? p.join('.') : `${here}.${p[0]}`; };
  for (const sql of files) {
    here = schema;
    const s = plainSql(sql);
    const re = new RegExp(`(?:^|;)\\s*set\\s+(?:local\\s+)?search_path\\s*(?:=|\\bto\\b)\\s*'?"?(\\w+)|\\bcreate\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}\\s*\\(|\\bdrop\\s+table\\s+(?:if\\s+exists\\s+)?${NAME}|\\balter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${NAME}\\s+([^;]*)`, 'gi');
    for (let m; (m = re.exec(s));) {
      if (m[1]) here = m[1].toLowerCase();
      else if (m[2]) {
        let depth = 1, i = re.lastIndex;
        const from = i;
        for (; i < s.length && depth; i++) depth += s[i] === '(' ? 1 : s[i] === ')' ? -1 : 0;
        const parts = s.slice(from, i - 1).split(/,(?![^(]*\))/);
        let key = null;
        for (const p of parts) {
          const t = /^\s*(?:constraint\s+"?\w+"?\s+)?primary\s+key\s*\(([^)]*)\)/i.exec(p);
          if (t) key = t[1].split(',').map(q).join(',');
          else if (/\bprimary\s+key\b/i.test(p)) key = q(/^\s*("?\w+"?)/.exec(p)[1]);
        }
        const n = full(m[2]);
        if (!keys.has(n)) keys.set(n, key);
      } else if (m[3]) keys.delete(full(m[3]));
      else {
        const n = full(m[4]);
        const pk = /add\s+(?:constraint\s+"?\w+"?\s+)?primary\s+key\s*\(([^)]*)\)/i.exec(m[5]);
        if (pk) keys.set(n, pk[1].split(',').map(q).join(','));
        const col = /add\s+column\s+(?:if\s+not\s+exists\s+)?("?\w+"?)[^,]*\bprimary\s+key\b/i.exec(m[5]);
        if (col) keys.set(n, q(col[1]));
        const to = /^rename\s+to\s+("?\w+"?)/i.exec(m[5]);
        if (to && keys.has(n)) { keys.set(`${n.split('.')[0]}.${q(to[1])}`, keys.get(n)); keys.delete(n); }
        const rc = /^rename\s+(?:column\s+)?("?\w+"?)\s+to\s+("?\w+"?)/i.exec(m[5]);
        if (rc && keys.get(n)) keys.set(n, keys.get(n).split(',').map((c) => (c === q(rc[1]) ? q(rc[2]) : c)).join(','));
      }
    }
  }
  return Object.fromEntries([...keys].filter(([, k]) => k).sort(([a], [b]) => (a < b ? -1 : 1)));
}

export function tableKeysFile() {
  const files = SOURCES.flatMap((p) => (p.endsWith('.sql') ? [p] : readdirSync(path.join(ROOT, p)).filter((f) => f.endsWith('.sql')).sort().map((f) => `${p}/${f}`)))
    .map((p) => readFileSync(path.join(ROOT, p), 'utf8'));
  const keys = { ...keysOf(files), ...VIEW_KEYS };
  const lines = Object.keys(keys).filter((n) => SCHEMAS.includes(n.split('.')[0])).sort().map((n) => `  '${n}': '${keys[n]}',`);
  if (lines.length < 50) throw new Error(`only ${lines.length} tables found: the migration files were not read`);
  return `// Written by scripts/gen-table-keys.mjs. Do not edit by hand.\n// The columns that tell two rows of a table or view apart, for complete-reads.ts.\nexport const TABLE_KEYS: Readonly<Record<string, string>> = {\n${lines.join('\n')}\n};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const text = tableKeysFile();
  const out = path.join(ROOT, OUT);
  if (!process.argv.includes('--check')) writeFileSync(out, text);
  else if (readFileSync(out, 'utf8') !== text) {
    console.error(`${OUT} is out of date. Run: node scripts/gen-table-keys.mjs`);
    process.exit(1);
  } else console.log(`${OUT} is up to date`);
}
