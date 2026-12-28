-- REVERSAL (revert the code first): select demo.drop_views(); alter table scm.reno_beta_line_plans drop column material_calculation; drop table scm.material_calculations; select demo.sync();
-- How many raw materials a kind of work needs, kept as settings.
--   material_calculations                     one row per kind of work: what staff measure, the totals worked out from it,
--                                             and one formula per group of raw material SKUs
--   reno_beta_line_plans.material_calculation what was typed on a sales order line and the formulas it used, so a formula
--                                             changed later never changes a saved line. The quantities stay in
--                                             so_line_materials, which production orders read.
-- Seeded for companies that hold the K&K ceiling boards. Additive: no existing row changes.
select demo.drop_views();
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create table scm.material_calculations (
  id uuid primary key default gen_random_uuid(),
  company_id bigint not null references public.companies(id),
  name text not null,
  sub_categories jsonb not null check (jsonb_typeof(sub_categories) = 'array'),
  starts_calculated boolean not null default true,
  measurements jsonb not null check (jsonb_typeof(measurements) = 'array'),
  totals jsonb not null default '[]' check (jsonb_typeof(totals) = 'array'),
  formulas jsonb not null default '[]' check (jsonb_typeof(formulas) = 'array'),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by bigint
);
create unique index material_calculations_name_key on scm.material_calculations (company_id, lower(name));
alter table scm.material_calculations owner to scm_engine;
alter table scm.material_calculations enable row level security;
revoke all on scm.material_calculations from anon, authenticated;
grant all on scm.material_calculations to service_role, pos_app;

alter table scm.reno_beta_line_plans add column material_calculation jsonb;

insert into scm.material_calculations (company_id, name, sub_categories, starts_calculated, measurements, totals, formulas)
select holder.company_id, seed.name, seed.sub_categories::jsonb, seed.starts_calculated, seed.measurements::jsonb, seed.totals::jsonb, seed.formulas::jsonb
from (select distinct company_id from scm.mfg_products where code = 'PLC-KNK-001') holder
cross join (values
  ('Plaster ceiling', '["PLASTER_CEILING"]', true,
   '[{"key":"ceiling_sqft","label":"Ceiling area","unit":"sqft","startsAt":null},{"key":"l_box_ft","label":"L box length","unit":"ft","startsAt":null}]',
   '[]',
   '[{"id":"ceiling_board","name":"Ceiling board","skuCodes":["PLC-KNK-001","PLC-KNK-002","PLC-KNK-004"],"basedOn":"ceiling_sqft","formula":"{ceiling_sqft} / 24","rounding":"up"},
     {"id":"ceiling_tee","name":"Ceiling tee","skuCodes":["PLC-KNK-005","PLC-KNK-006","PLC-KNK-007","PLC-KNK-008","PLC-KNK-009","PLC-KNK-010"],"basedOn":"ceiling_sqft","formula":"roundup({ceiling_sqft} / 24) * 6","rounding":"up"},
     {"id":"l_box","name":"L box","skuCodes":["PLC-KNK-011","PLC-KNK-012","PLC-KNK-013","PLC-KNK-014","PLC-KNK-015","PLC-KNK-016","PLC-KNK-017","PLC-KNK-018","PLC-KNK-019"],"basedOn":"l_box_ft","formula":"{l_box_ft} / 8","rounding":"up"}]'),
  ('Partition', '["PARTITION"]', true,
   '[{"key":"left_sqft","label":"Left side","unit":"sqft","startsAt":null},{"key":"right_sqft","label":"Right side","unit":"sqft","startsAt":null},{"key":"front_sqft","label":"Front","unit":"sqft","startsAt":null},{"key":"partition_count","label":"Number of partitions","unit":"","startsAt":1}]',
   '[{"key":"partition_sqft","label":"Partition area","unit":"sqft","formula":"{left_sqft} + {right_sqft} + {front_sqft}"}]',
   '[{"id":"partition_board","name":"Partition board","skuCodes":["PTN-KNK-002","PTN-KNK-003","PTN-KNK-004","PTN-KNK-013","PTN-KNK-014","PTN-KNK-015"],"basedOn":"partition_sqft","formula":"{partition_sqft} / 24","rounding":"up"},
     {"id":"partition_channel","name":"Partition channel","skuCodes":["PTN-KNK-030","PTN-KNK-031"],"basedOn":"partition_sqft","formula":"roundup({partition_sqft} / 24) * 6","rounding":"up"},
     {"id":"corner_bead","name":"Corner bead","skuCodes":["PLC-KNK-058","PLC-KNK-059","PLC-KNK-060"],"basedOn":"partition_count","formula":"{partition_count} * 2","rounding":"up"}]'),
  ('Painting', '["PAINTING"]', false,
   '[{"key":"perimeter_ft","label":"Room perimeter","unit":"ft","startsAt":null},{"key":"height_ft","label":"Ceiling height","unit":"ft","startsAt":null},{"key":"openings_sqft","label":"Doors and windows","unit":"sqft","startsAt":0},{"key":"coats","label":"Coats","unit":"","startsAt":2}]',
   '[{"key":"wall_sqft","label":"Wall area to paint","unit":"sqft","formula":"{perimeter_ft} * {height_ft} - {openings_sqft}"}]',
   '[{"id":"easywash_5l","name":"Nippon Easywash 5L","skuCodes":["PNT-KNK-004"],"basedOn":"wall_sqft","formula":"{wall_sqft} / 112 * {coats} * 1.05 / 5","rounding":"up"}]')
) as seed(name, sub_categories, starts_calculated, measurements, totals, formulas);

select demo.sync();
notify pgrst, 'reload schema';
