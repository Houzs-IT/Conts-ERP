-- REVERSAL (revert the code first): select demo.drop_views(); drop index scm.material_calculations_work_idx; create unique index material_calculations_work_key on scm.material_calculations (company_id, work_sku_id); select demo.sync(); (fails while one work has two calculations: delete the extra ones first)
-- One calculation holds one formula. A work may have several calculations, each for its own raw materials.
-- A row with several formulas keeps the first; every other one becomes a row of its own, with the same inputs.
-- APPLY before the engine code that saves a second calculation for a work.
select demo.drop_views();
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

drop index scm.material_calculations_work_key;
create index material_calculations_work_idx on scm.material_calculations (company_id, work_sku_id);

insert into scm.material_calculations (company_id, name, sub_categories, measurements, formulas, work_sku_id, updated_by)
select calculation.company_id, calculation.name, calculation.sub_categories, calculation.measurements, jsonb_build_array(entry.formula), calculation.work_sku_id, calculation.updated_by
from scm.material_calculations calculation
cross join lateral jsonb_array_elements(calculation.formulas) with ordinality as entry(formula, position)
where entry.position > 1 and (calculation.formulas->0->'text' is not null or calculation.formulas->0->'parts' is not null);

update scm.material_calculations set formulas = jsonb_build_array(formulas->0), version = version + 1
where jsonb_array_length(formulas) > 1 and (formulas->0->'text' is not null or formulas->0->'parts' is not null);

select demo.sync();
notify pgrst, 'reload schema';
