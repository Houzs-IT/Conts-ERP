// The engine's starter lists (chart of accounts, dropdowns, localities, categories, sizes, add-ons), adjusted to load in
// one transaction. Used by the production seed step (scripts/engine-production.mjs) and by the store review copy.
import fs from 'node:fs';

const FILE = new URL('../../engine/backend/scripts/scm-schema/seed-scm-reference-data.sql', import.meta.url);

export function referenceSql() {
  return fs.readFileSync(FILE, 'utf8')
    .replace(/^BEGIN;\s*$/m, '').replace(/^COMMIT;\s*$/m, '')
    .replace(/ON CONFLICT \([^)]*\) DO NOTHING/g, 'ON CONFLICT DO NOTHING')
    .replace(/INSERT INTO scm\.so_settings \(key, enabled, label\)\s*VALUES \('pos_product_remark', true, '([^']*)'\)/,
      "INSERT INTO scm.so_settings (key, enabled, label, company_id) VALUES ('pos_product_remark', true, '$1', (SELECT id FROM public.companies ORDER BY id LIMIT 1))");
}
