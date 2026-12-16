-- Supply chain > Procurement splits off Products, Suppliers and Goods receipt, and Warehouse splits off Stock adjustments,
-- Transfers and Stock take. Each new box copies every stored row of its parent, at every scope, as 0309 did for
-- Production and 0478 for the Sales order boxes. A scope with no row of its parent reaches the new boxes through the
-- Supply chain category, as it reached the parent.
--
-- Six new powers (Override line price, Remove processing date, Change product setup, Raise PO amendment, Approve PO
-- amendment, Supervise stock takes) start empty: before this, no level on the chart gave their engine keys.
--
-- Nobody's access changes on the day it ships.
--
-- APPLY before deploying the Property OS change: production through the GitHub workflow "Apply migrations to production"
-- with only=0489, dry run first.
-- REVERSAL: DELETE FROM pos.access_rules WHERE updated_by = 'migration 0489';
set local search_path = pos;

WITH split(parent, area) AS (VALUES
  ('scProcurement', 'scProducts'), ('scProcurement', 'scSuppliers'), ('scProcurement', 'scGoodsReceipt'),
  ('scWarehouse', 'scStockAdjustments'), ('scWarehouse', 'scStockTransfers'), ('scWarehouse', 'scStockTakes'))
INSERT INTO access_rules (scope, scope_id, area, level, updated_by)
SELECT r.scope, r.scope_id, s.area, r.level, 'migration 0489'
FROM access_rules r
JOIN split s ON s.parent = r.area
ON CONFLICT (scope, scope_id, area) DO NOTHING;
