-- REVERSAL (revert the code first): select demo.drop_views(); drop index scm.material_calculations_work_key; alter table scm.material_calculations drop column work_sku_id; create unique index material_calculations_name_key on scm.material_calculations (company_id, lower(name)); select demo.sync();
-- A raw material calculation belongs to one Works SKU instead of a work sub-category.
--   material_calculations.work_sku_id   the Works SKU; null when no SKU matched or the SKU was deleted
-- Existing rows take their company's WORKS SKU coded RN-<first sub-category>; where two rows match one SKU, the latest
-- changed takes it. Names may now repeat (they follow the SKU). Formulas are not rewritten.
-- APPLY before the engine code that saves calculations.
select demo.drop_views();
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.material_calculations add column work_sku_id text references scm.mfg_products(id) on delete set null;

with matched as (
  select calculation.id, sku.id as sku_id,
         row_number() over (partition by calculation.company_id, sku.id order by calculation.updated_at desc, calculation.id) as pick
  from scm.material_calculations calculation
  cross join lateral (
    select product.id from scm.mfg_products product
    where product.company_id = calculation.company_id and product.category::text = 'WORKS'
      and product.code = 'RN-' || (calculation.sub_categories->>0)
    order by product.id limit 1
  ) sku
)
update scm.material_calculations calculation set work_sku_id = matched.sku_id
from matched where matched.id = calculation.id and matched.pick = 1;

drop index scm.material_calculations_name_key;
create unique index material_calculations_work_key on scm.material_calculations (company_id, work_sku_id);

select demo.sync();
notify pgrst, 'reload schema';
