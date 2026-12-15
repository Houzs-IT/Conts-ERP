-- REVERSAL: drop index if exists scm.idx_smb_company_item;
-- The product lookups pick each product's binding with `where smb.item_code = p.code and smb.company_id = p.company_id`
-- inside a lateral join, once per product row. The existing (material_kind, item_code) index cannot serve a filter
-- without material_kind, so every product scanned the company's whole binding list (renovation /lookups/products took
-- about 4.3s a call). Plain, not CONCURRENTLY: scripts/migrate-pg.mjs runs each file inside a transaction.
set local search_path = scm, public, extensions;

create index if not exists idx_smb_company_item on scm.supplier_material_bindings (company_id, item_code);
