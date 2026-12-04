-- REVERSAL: drop index if exists scm.idx_smb_item_code;
-- v_inventory_product_totals picks each product's main supplier with `where smb.item_code = p.code` and no company
-- filter, once per product row. idx_smb_company_item (0422) leads with company_id, so each product read the whole
-- index: about 1.2 s per 1,000 products on the inventory /products list.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0435.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create index if not exists idx_smb_item_code on scm.supplier_material_bindings (item_code);
