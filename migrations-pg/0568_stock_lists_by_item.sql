-- The stock lists name the item each SKU belongs to, so the sizes of one paint show as one row (see 0565).
--   v_inventory_product_totals and v_inventory_all_skus gain item_key, parent_code, parent_name and sku_status, at the end.
--   parent_code and parent_name are null for a SKU that is its own item.
-- An inactive SKU that still has stock stays on both lists: it used to vanish with its stock.
--
-- APPLY: after 0565, before the engine code that reads the new columns.
-- REVERSAL: drop both views and create them again without the four last columns and with only the ACTIVE condition (the text they had in engine migration 0307), owner scm_engine, all granted to service_role and pos_app.
set local lock_timeout = '5s';

create or replace view scm.v_inventory_product_totals as
SELECT p.code AS item_code,
    p.name AS product_name,
    p.category,
    p.size_label,
    p.base_price_sen,
    p.price1_sen,
    p.branding,
    COALESCE(b.qty, 0::numeric) AS total_qty,
    COALESCE(v.value_sen, 0::bigint) AS total_value_sen,
    b.last_movement_at,
    ms.supplier_code AS main_supplier_code,
    ms.supplier_name AS main_supplier_name,
    ms.unit_price_sen AS main_supplier_price_sen,
    p.company_id,
    scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) AS item_key,
    CASE WHEN scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) <> p.id THEN p.base_model END AS parent_code,
    CASE WHEN scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) <> p.id THEN scm.sku_item_name(p.name, p.size_label) END AS parent_name,
    p.status::text AS sku_status
   FROM scm.mfg_products p
     LEFT JOIN ( SELECT inventory_balances.item_code,
            inventory_balances.company_id,
            sum(inventory_balances.qty) AS qty,
            max(inventory_balances.last_movement_at) AS last_movement_at
           FROM scm.inventory_balances
          GROUP BY inventory_balances.item_code, inventory_balances.company_id) b ON b.item_code = p.code AND b.company_id = p.company_id
     LEFT JOIN ( SELECT inventory_lots.item_code,
            inventory_lots.company_id,
            sum(inventory_lots.qty_remaining * inventory_lots.unit_cost_sen) AS value_sen
           FROM scm.inventory_lots
          WHERE inventory_lots.qty_remaining > 0
          GROUP BY inventory_lots.item_code, inventory_lots.company_id) v ON v.item_code = p.code AND v.company_id = p.company_id
     LEFT JOIN LATERAL ( SELECT sup.code AS supplier_code,
            sup.name AS supplier_name,
            smb.unit_price_sen
           FROM scm.supplier_material_bindings smb
             JOIN scm.suppliers sup ON sup.id = smb.supplier_id
          WHERE smb.item_code = p.code
          ORDER BY smb.is_main_supplier DESC, smb.unit_price_sen
         LIMIT 1) ms ON true
  WHERE (p.status = 'ACTIVE'::scm.mfg_product_status OR COALESCE(b.qty, 0::numeric) <> 0::numeric);

create or replace view scm.v_inventory_all_skus as
SELECT p.code AS item_code,
    p.name AS product_name,
    p.category,
    p.size_label,
    w.id AS warehouse_id,
    w.code AS warehouse_code,
    w.name AS warehouse_name,
    COALESCE(b.qty, 0::numeric) AS qty,
    b.last_movement_at,
    COALESCE(v.value_sen, 0::bigint) AS value_sen,
    ms.supplier_code AS main_supplier_code,
    ms.supplier_name AS main_supplier_name,
    ms.unit_price_sen AS main_supplier_price_sen,
    w.company_id,
    scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) AS item_key,
    CASE WHEN scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) <> p.id THEN p.base_model END AS parent_code,
    CASE WHEN scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) <> p.id THEN scm.sku_item_name(p.name, p.size_label) END AS parent_name,
    p.status::text AS sku_status
   FROM scm.mfg_products p
     CROSS JOIN scm.warehouses w
     LEFT JOIN ( SELECT inventory_balances.warehouse_id,
            inventory_balances.item_code,
            sum(inventory_balances.qty) AS qty,
            max(inventory_balances.last_movement_at) AS last_movement_at
           FROM scm.inventory_balances
          GROUP BY inventory_balances.warehouse_id, inventory_balances.item_code) b ON b.warehouse_id = w.id AND b.item_code = p.code
     LEFT JOIN ( SELECT inventory_lots.warehouse_id,
            inventory_lots.item_code,
            sum(inventory_lots.qty_remaining * inventory_lots.unit_cost_sen) AS value_sen
           FROM scm.inventory_lots
          WHERE inventory_lots.qty_remaining > 0
          GROUP BY inventory_lots.warehouse_id, inventory_lots.item_code) v ON v.warehouse_id = w.id AND v.item_code = p.code
     LEFT JOIN LATERAL ( SELECT sup.code AS supplier_code,
            sup.name AS supplier_name,
            smb.unit_price_sen
           FROM scm.supplier_material_bindings smb
             JOIN scm.suppliers sup ON sup.id = smb.supplier_id
          WHERE smb.item_code = p.code
          ORDER BY smb.is_main_supplier DESC, smb.unit_price_sen
         LIMIT 1) ms ON true
  WHERE w.is_active = true AND (p.status = 'ACTIVE'::scm.mfg_product_status OR COALESCE(b.qty, 0::numeric) <> 0::numeric) AND p.company_id = w.company_id;

notify pgrst, 'reload schema';
select demo.sync();
