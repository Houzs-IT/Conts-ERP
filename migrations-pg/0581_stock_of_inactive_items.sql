-- REVERSAL: create or replace both views as in 0044 (the WHERE asks for ACTIVE only).
-- GRANTS: create or replace keeps them.
--
-- An item made inactive while some of it is still in the warehouse left the Stock page, its totals and every stock take:
-- on 30 Dec 2026 LED-GEN-COB8-5M-3K, 12 pieces, RM 440, was in Analytics (RM 11,920.01) and not in Balances (RM 11,480.01).
-- It now stays on them until its stock is 0, in the warehouses that hold it. Inactive items without stock stay off, and
-- an inactive item can still not be put on a new order: the pickers read the products, not these views.
-- Both views as 0044 has them; only the last WHERE changes. No row is changed.
-- Skipped where the views already list each SKU's status (column sku_status): that later version of them, not on main yet,
-- has the same rule, and staging had it before this file.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0581_stock_of_inactive_items, dry
-- run first.

set local lock_timeout = '5s';

do $do$ begin
if exists (select 1 from pg_attribute where attrelid = 'scm.v_inventory_all_skus'::regclass and attname = 'sku_status' and not attisdropped) then
  raise notice 'the stock views already keep inactive items that have stock';
  return;
end if;

create or replace view scm."v_inventory_all_skus" as
 SELECT p.code AS item_code,
    p.name AS product_name,
    p.category,
    p.size_label,
    w.id AS warehouse_id,
    w.code AS warehouse_code,
    w.name AS warehouse_name,
    COALESCE(b.qty, (0)::numeric) AS qty,
    b.last_movement_at,
    COALESCE(v.value_sen, (0)::bigint) AS value_sen,
    ms.supplier_code AS main_supplier_code,
    ms.supplier_name AS main_supplier_name,
    ms.unit_price_sen AS main_supplier_price_sen,
    w.company_id
   FROM ((((scm.mfg_products p
     CROSS JOIN scm.warehouses w)
     LEFT JOIN ( SELECT inventory_balances.warehouse_id,
            inventory_balances.item_code,
            sum(inventory_balances.qty) AS qty,
            max(inventory_balances.last_movement_at) AS last_movement_at
           FROM scm.inventory_balances
          GROUP BY inventory_balances.warehouse_id, inventory_balances.item_code) b ON (((b.warehouse_id = w.id) AND (b.item_code = p.code))))
     LEFT JOIN ( SELECT inventory_lots.warehouse_id,
            inventory_lots.item_code,
            sum((inventory_lots.qty_remaining * inventory_lots.unit_cost_sen)) AS value_sen
           FROM scm.inventory_lots
          WHERE (inventory_lots.qty_remaining > 0)
          GROUP BY inventory_lots.warehouse_id, inventory_lots.item_code) v ON (((v.warehouse_id = w.id) AND (v.item_code = p.code))))
     LEFT JOIN LATERAL ( SELECT sup.code AS supplier_code,
            sup.name AS supplier_name,
            smb.unit_price_sen
           FROM (scm.supplier_material_bindings smb
             JOIN scm.suppliers sup ON ((sup.id = smb.supplier_id)))
          WHERE (smb.item_code = p.code)
          ORDER BY smb.is_main_supplier DESC, smb.unit_price_sen
         LIMIT 1) ms ON (true))
  WHERE ((w.is_active = true) AND ((p.status = 'ACTIVE'::scm.mfg_product_status) OR (COALESCE(b.qty, (0)::numeric) <> (0)::numeric)) AND (p.company_id = w.company_id));

create or replace view scm."v_inventory_product_totals" as
 SELECT p.code AS item_code,
    p.name AS product_name,
    p.category,
    p.size_label,
    p.base_price_sen,
    p.price1_sen,
    p.branding,
    COALESCE(b.qty, (0)::numeric) AS total_qty,
    COALESCE(v.value_sen, (0)::bigint) AS total_value_sen,
    b.last_movement_at,
    ms.supplier_code AS main_supplier_code,
    ms.supplier_name AS main_supplier_name,
    ms.unit_price_sen AS main_supplier_price_sen,
    p.company_id
   FROM (((scm.mfg_products p
     LEFT JOIN ( SELECT inventory_balances.item_code,
            inventory_balances.company_id,
            sum(inventory_balances.qty) AS qty,
            max(inventory_balances.last_movement_at) AS last_movement_at
           FROM scm.inventory_balances
          GROUP BY inventory_balances.item_code, inventory_balances.company_id) b ON (((b.item_code = p.code) AND (b.company_id = p.company_id))))
     LEFT JOIN ( SELECT inventory_lots.item_code,
            inventory_lots.company_id,
            sum((inventory_lots.qty_remaining * inventory_lots.unit_cost_sen)) AS value_sen
           FROM scm.inventory_lots
          WHERE (inventory_lots.qty_remaining > 0)
          GROUP BY inventory_lots.item_code, inventory_lots.company_id) v ON (((v.item_code = p.code) AND (v.company_id = p.company_id))))
     LEFT JOIN LATERAL ( SELECT sup.code AS supplier_code,
            sup.name AS supplier_name,
            smb.unit_price_sen
           FROM (scm.supplier_material_bindings smb
             JOIN scm.suppliers sup ON ((sup.id = smb.supplier_id)))
          WHERE (smb.item_code = p.code)
          ORDER BY smb.is_main_supplier DESC, smb.unit_price_sen
         LIMIT 1) ms ON (true))
  WHERE ((p.status = 'ACTIVE'::scm.mfg_product_status) OR (COALESCE(b.qty, (0)::numeric) <> (0)::numeric));
end $do$;
