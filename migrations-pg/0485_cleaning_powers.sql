-- Operations > Cleaning gets three powers set one tick at a time: Cleaner pay (the Pay tab and each job's pay), Cleaning:
-- outside billing (invoices to outside clients and their payments) and Set cleaning prices (price table, unit prices,
-- price raises and the service price list).
--
-- Nobody's access changes on the day it ships. Each power gets, at each scope, the level that scope gave Cleaning
-- (Cleaner pay and outside billing: the same level; Set cleaning prices: Full only). A power takes no category baseline,
-- so where a scope reached Cleaning through the Operations category, the category's level is written on the power
-- itself, at the scope where resolveRole (functions/_lib/access.ts) would have found it, as 0478 did for Sales order.
--
-- APPLY before deploying the Property OS change: production through the GitHub workflow "Apply migrations to production"
-- with only=0485, dry run first.
-- REVERSAL: DELETE FROM pos.access_rules WHERE updated_by = 'migration 0485';
set local search_path = pos;

WITH power(area) AS (VALUES ('cleaningPay'), ('cleaningBilling'), ('cleaningPrices')),
real_rules AS (
  SELECT scope, scope_id, area, level FROM access_rules WHERE level IN ('none', 'view', 'edit', 'full')
),
at_scope AS (
  SELECT p.area, 'user' AS scope, own.scope_id, own.level
  FROM power p JOIN real_rules own ON own.scope = 'user' AND own.area = 'cleaning'
  UNION ALL
  SELECT p.area, 'department', d.id, COALESCE(own.level, grp.level)
  FROM power p CROSS JOIN departments d
  LEFT JOIN real_rules own ON own.scope = 'department' AND own.scope_id = d.id AND own.area = 'cleaning'
  LEFT JOIN real_rules grp ON grp.scope = 'department' AND grp.scope_id = d.id AND grp.area = 'group:Operations'
  WHERE COALESCE(own.level, grp.level) IS NOT NULL
  UNION ALL
  SELECT p.area, 'position', pos.id, COALESCE(own.level, CASE WHEN dept.level IS NULL THEN grp.level END)
  FROM power p CROSS JOIN positions pos
  LEFT JOIN real_rules own ON own.scope = 'position' AND own.scope_id = pos.id AND own.area = 'cleaning'
  LEFT JOIN real_rules dept ON dept.scope = 'department' AND dept.scope_id = pos.department_id AND dept.area = 'cleaning'
  LEFT JOIN real_rules grp ON grp.scope = 'position' AND grp.scope_id = pos.id AND grp.area = 'group:Operations'
  WHERE COALESCE(own.level, CASE WHEN dept.level IS NULL THEN grp.level END) IS NOT NULL
)
INSERT INTO access_rules (scope, scope_id, area, level, updated_by)
SELECT scope, scope_id, area,
  CASE WHEN area = 'cleaningPrices' AND level <> 'full' THEN 'none' ELSE level END,
  'migration 0485'
FROM at_scope
ON CONFLICT (scope, scope_id, area) DO NOTHING;
