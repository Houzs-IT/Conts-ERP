-- Supply chain > Sales order splits into its own boxes: Quotations, Packages, VO, Delivery orders and Delivery returns
-- (each copies every stored Sales order row, at every scope, as 0309 did for Production), plus four powers set one tick
-- at a time: Pick another salesperson, See every salesperson's orders, Payment terms and letterheads and Bill own renovation
-- instalments.
--
-- Nobody's access changes on the day it ships. Each power gets, at each scope, the level that scope gave the old rule
-- (See every salesperson's orders: Invoices and payments at any level; Payment terms and letterheads: Sales order at Full; Bill own
-- renovation instalments: Sales order at Edit or Full). A power takes no category baseline, so where a scope reached the
-- old rule through the Supply chain category, the category's level is written on the power itself, at the scope where
-- resolveRole (functions/_lib/access.ts) would have found it. Pick another salesperson starts empty: no box gave it before.
--
-- APPLY before deploying the Property OS change: production through the GitHub workflow "Apply migrations to production"
-- with only=0478, dry run first.
-- REVERSAL: DELETE FROM pos.access_rules WHERE updated_by = 'migration 0478';
set local search_path = pos;

WITH split(area) AS (VALUES ('scQuotations'), ('scPackages'), ('scVariationOrders'), ('scDeliveryOrders'), ('scDeliveryReturns'))
INSERT INTO access_rules (scope, scope_id, area, level, updated_by)
SELECT r.scope, r.scope_id, s.area, r.level, 'migration 0478'
FROM access_rules r
CROSS JOIN split s
WHERE r.area = 'scSales'
ON CONFLICT (scope, scope_id, area) DO NOTHING;

WITH power(area, source) AS (VALUES ('soSeeAllOrders', 'scInvoices'), ('renoTerms', 'scSales'), ('renoBillOwn', 'scSales')),
real_rules AS (
  SELECT scope, scope_id, area, level FROM access_rules WHERE level IN ('none', 'view', 'edit', 'full')
),
at_scope AS (
  SELECT p.area, 'user' AS scope, own.scope_id, own.level
  FROM power p JOIN real_rules own ON own.scope = 'user' AND own.area = p.source
  UNION ALL
  SELECT p.area, 'department', d.id, COALESCE(own.level, grp.level)
  FROM power p CROSS JOIN departments d
  LEFT JOIN real_rules own ON own.scope = 'department' AND own.scope_id = d.id AND own.area = p.source
  LEFT JOIN real_rules grp ON grp.scope = 'department' AND grp.scope_id = d.id AND grp.area = 'group:Supply chain'
  WHERE COALESCE(own.level, grp.level) IS NOT NULL
  UNION ALL
  SELECT p.area, 'position', pos.id, COALESCE(own.level, CASE WHEN dept.level IS NULL THEN grp.level END)
  FROM power p CROSS JOIN positions pos
  LEFT JOIN real_rules own ON own.scope = 'position' AND own.scope_id = pos.id AND own.area = p.source
  LEFT JOIN real_rules dept ON dept.scope = 'department' AND dept.scope_id = pos.department_id AND dept.area = p.source
  LEFT JOIN real_rules grp ON grp.scope = 'position' AND grp.scope_id = pos.id AND grp.area = 'group:Supply chain'
  WHERE COALESCE(own.level, CASE WHEN dept.level IS NULL THEN grp.level END) IS NOT NULL
)
INSERT INTO access_rules (scope, scope_id, area, level, updated_by)
SELECT scope, scope_id, area,
  CASE area
    WHEN 'renoTerms' THEN CASE WHEN level = 'full' THEN 'full' ELSE 'none' END
    WHEN 'renoBillOwn' THEN CASE WHEN level = 'view' THEN 'none' ELSE level END
    ELSE level
  END,
  'migration 0478'
FROM at_scope
ON CONFLICT (scope, scope_id, area) DO NOTHING;
