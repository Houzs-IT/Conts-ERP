-- A department fixed to one company no longer hides the other company's areas from its roles (functions/_lib/access.ts
-- resolveRole): what is ticked is what they get. Older migrations (0172 copied 'group:Dream Crafter' to every role)
-- left ticks on the other company's groups that nobody chose and that the old rule kept hidden. This removes those role
-- ticks (nothing set is No access), so nobody gains or loses anything when the new code goes live. Removed, not set to
-- 'none': a stored 'none' on a position would beat a department tick added later.
--
--   Only department and position rules of 'staff' departments on 'conts' or 'dream_crafter'. A 'both' department is
--   narrowed per person instead (narrowedSideSql). A person's own rules (scope 'user') are kept.
--   The Conts departments: Service cases and Supply chain. Dream Crafter departments: Home, Reservations, Operations,
--   HR, Units and Growth. Group rows and their areas (the AREAS list in access.ts) both. 'none' rows are left alone.
--
-- APPLY: with the code that drops the department side check, staging first (node scripts/migrate-pg.mjs).
-- BACKUP: the rows removed are copied to backup.access_rules_0451 first (its own schema: every pos table needs a
--         demo_pos view, scripts/api-checks/demo-mode.mjs).
-- REVERSAL: INSERT INTO pos.access_rules SELECT * FROM backup.access_rules_0451 ON CONFLICT DO NOTHING;
--           DROP TABLE backup.access_rules_0451;
set local search_path = pos;

CREATE TEMP TABLE closed_by_company (side TEXT NOT NULL, area TEXT NOT NULL) ON COMMIT DROP;
INSERT INTO closed_by_company (side, area)
SELECT 'conts', unnest(ARRAY[
  'group:Service cases', 'serviceCases', 'serviceMetrics', 'serviceSettings', 'serviceMyCases',
  'group:Supply chain', 'myCommission', 'scSales', 'scInvoices', 'scConsignment', 'scProcurement', 'scProduction',
  'scTransportPlan', 'scWarehouse'
])
UNION ALL
SELECT 'dream_crafter', unnest(ARRAY[
  'group:Home', 'dashboard', 'portfolio', 'performance',
  'group:Reservations', 'calendar', 'reservations', 'guests',
  'group:Operations', 'operations', 'cleaning', 'maintenance',
  'group:HR', 'hr',
  'group:Units', 'reports', 'properties', 'scheduledChanges', 'agentToLet', 'unitSettings', 'passKeys', 'owners',
  'contracts', 'deductions', 'lockIncome', 'lockDeductions', 'lockO2', 'unlockStep', 'makeFinal', 'unlockFinal',
  'group:Growth', 'pricing', 'reviews', 'comms', 'automations'
]);

CREATE TEMP TABLE role_rules_to_untick ON COMMIT DROP AS
SELECT r.scope, r.scope_id, r.area
  FROM access_rules r
  LEFT JOIN positions p ON r.scope = 'position' AND p.id = r.scope_id
  JOIN departments d ON d.id = CASE WHEN r.scope = 'department' THEN r.scope_id ELSE p.department_id END
  JOIN closed_by_company c ON c.side = d.side AND c.area = r.area
 WHERE r.scope IN ('department', 'position')
   AND d.kind = 'staff'
   AND r.level <> 'none';

CREATE SCHEMA IF NOT EXISTS backup;
CREATE TABLE backup.access_rules_0451 AS
SELECT r.* FROM access_rules r
  JOIN role_rules_to_untick t ON t.scope = r.scope AND t.scope_id = r.scope_id AND t.area = r.area;

DELETE FROM access_rules r
 USING role_rules_to_untick t
 WHERE t.scope = r.scope AND t.scope_id = r.scope_id AND t.area = r.area;
