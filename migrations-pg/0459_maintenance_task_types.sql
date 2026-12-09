-- 0459_maintenance_task_types: the maintenance job list (chew's task flow, 9 Dec 2026, "可以，开始做"): every kind of job a
-- technician can be sent to do, by category, with what the Maintenance department charges for it and what the
-- technician is paid. Step 1 of the task flow: the list and its prices only; no job reads them yet.
--
--   maintenance_task_types   one kind of job: Pass key, Open door, Defect check, Small item ... (the spec's list)
--     .code                  the spec's kinds keep a fixed key (pass_key, check_item ...) for the code that treats one
--                            specially; a kind added on screen has none
--     .category              keys (Keys & access) | check | delivery | other
--     .asks_outsource        1 = the technician finishes it with Done or Need outsource (Defect check, Check new unit,
--                            Site check, Check item)
--     .needs_check_target    1 = adding it asks what to check (Check item)
--     .needs_free_text       1 = adding it asks for the job in words (Other (type it))
--     .direct_outsource      1 = no technician: it goes straight to the office to arrange a contractor (Pest control)
--     .with_helper           1 = a second technician may help, named when it is finished; the pay is split equally
--                            (Big item + helper)
--     .sort_order, .active   the order on screen; a retired kind (0) stays for the jobs that used it
--   maintenance_task_prices  dated: (kind, effective_from) -> dept_charge, tech_pay, in sen; null = not set yet. A job
--                            takes the prices in force on the day the technician finishes it, so a change applies from
--                            its date. Both count on that day (MYT): the charge as the Maintenance department's income,
--                            the pay as the technician's (chew, 9 Dec 2026: "技术员完成那天"). Not the owner's price:
--                            what the owner pays is decided when the office closes the job. Prices come from chew; the
--                            first ones start 1 Nov 2026.
--
-- Changed on Maintenance > Job list by management, or by someone given "Maintenance job list" on Users and roles
-- (functions/api/maintenance/task-types); the rest of the office sees it.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0459, dry run first.
-- REVERSAL (revert the code first; it reads the tables only once they are there):
--   DROP TABLE pos.maintenance_task_prices; DROP TABLE pos.maintenance_task_types;
--   select demo.sync();
set local search_path = pos;
set local lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS maintenance_task_types (
  id                  TEXT PRIMARY KEY,
  code                TEXT UNIQUE CHECK (code IS NULL OR code ~ '^[a-z][a-z0-9_]{1,39}$'),
  category            TEXT NOT NULL CHECK (category IN ('keys', 'check', 'delivery', 'other')),
  name                TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 80),
  asks_outsource      INTEGER NOT NULL DEFAULT 0 CHECK (asks_outsource IN (0, 1)),
  needs_check_target  INTEGER NOT NULL DEFAULT 0 CHECK (needs_check_target IN (0, 1)),
  needs_free_text     INTEGER NOT NULL DEFAULT 0 CHECK (needs_free_text IN (0, 1)),
  direct_outsource    INTEGER NOT NULL DEFAULT 0 CHECK (direct_outsource IN (0, 1)),
  with_helper         INTEGER NOT NULL DEFAULT 0 CHECK (with_helper IN (0, 1)),
  sort_order          INTEGER NOT NULL DEFAULT 0,
  active              INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  -- A kind sent straight to a contractor has no technician to ask Need outsource or to bring a helper.
  CONSTRAINT maintenance_task_types_direct_check CHECK (direct_outsource = 0 OR (asks_outsource = 0 AND with_helper = 0))
);
-- One active kind of a name in a category.
CREATE UNIQUE INDEX IF NOT EXISTS maintenance_task_types_name_key ON maintenance_task_types (category, lower(btrim(name))) WHERE active = 1;

CREATE TABLE IF NOT EXISTS maintenance_task_prices (
  type_id         TEXT NOT NULL REFERENCES maintenance_task_types(id) ON DELETE CASCADE,
  effective_from  TEXT NOT NULL CHECK (effective_from ~ '^\d{4}-\d{2}-\d{2}$'),
  dept_charge     INTEGER CHECK (dept_charge IS NULL OR dept_charge >= 0),
  tech_pay        INTEGER CHECK (tech_pay IS NULL OR tech_pay >= 0),
  created_at      TEXT NOT NULL,
  created_by      TEXT REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (type_id, effective_from),
  CONSTRAINT maintenance_task_prices_some_check CHECK (dept_charge IS NOT NULL OR tech_pay IS NOT NULL)
);

-- The spec's list (task-flow-spec.md, section 2), with Pest control as a kind sent straight to a contractor (chew,
-- 9 Dec 2026). No prices: chew sends them.
INSERT INTO maintenance_task_types (id, code, category, name, asks_outsource, needs_check_target, needs_free_text, direct_outsource, with_helper, sort_order, created_at, updated_at)
SELECT 'mtt-' || replace(x.code, '_', '-'), x.code, x.category, x.name, x.asks, x.target, x.free, x.direct, x.helper, x.sort,
       to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
FROM (VALUES
  ('pass_key',                'keys',     'Pass key',                0, 0, 0, 0, 0, 10),
  ('open_door',               'keys',     'Open door',               0, 0, 0, 0, 0, 20),
  ('duplicate_key',           'keys',     'Duplicate key',           0, 0, 0, 0, 0, 30),
  ('change_holder_battery',   'keys',     'Change holder & battery', 0, 0, 0, 0, 0, 40),
  ('change_mailbox_passcode', 'keys',     'Change mailbox passcode', 0, 0, 0, 0, 0, 50),
  ('defect_check',            'check',    'Defect check',            1, 0, 0, 0, 0, 10),
  ('check_new_unit',          'check',    'Check new unit',          1, 0, 0, 0, 0, 20),
  ('site_check',              'check',    'Site check',              1, 0, 0, 0, 0, 30),
  ('check_item',              'check',    'Check item',              1, 1, 0, 0, 0, 40),
  ('mailbox_check_document',  'check',    'Mailbox check document',  0, 0, 0, 0, 0, 50),
  ('record_video',            'check',    'Record video',            0, 0, 0, 0, 0, 60),
  ('small_item',              'delivery', 'Small item',              0, 0, 0, 0, 0, 10),
  ('big_item',                'delivery', 'Big item',                0, 0, 0, 0, 0, 20),
  ('big_item_helper',         'delivery', 'Big item + helper',       0, 0, 0, 0, 1, 30),
  ('lock_box',                'delivery', 'Lock box',                0, 0, 0, 0, 0, 40),
  ('mo_apply',                'other',    'MO apply',                0, 0, 0, 0, 0, 10),
  ('other',                   'other',    'Other (type it)',         0, 0, 1, 0, 0, 20),
  ('pest_control',            'other',    'Pest control',            0, 0, 0, 1, 0, 30)
) AS x(code, category, name, asks, target, free, direct, helper, sort)
ON CONFLICT DO NOTHING;

ALTER TABLE maintenance_task_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE maintenance_task_prices ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON maintenance_task_types TO pos_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON maintenance_task_prices TO pos_app;
-- Owned by the API's role, as every pos table (0450h): row security does not hold back the owner, so the API reads
-- the rows.
ALTER TABLE maintenance_task_types OWNER TO pos_app;
ALTER TABLE maintenance_task_prices OWNER TO pos_app;
-- Demo mode mirrors every pos table (0203): its views take the new ones.
select demo.sync();
