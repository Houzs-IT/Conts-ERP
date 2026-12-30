-- REVERSAL (revert the code first): drop function scm.rename_production_code(bigint, text, text); then re-create the three
--   triggers below without their "when" line (their definitions are in 0240, 0246 and 0247).
--
-- Renaming a product code left the old code on production orders, their materials, the compositions, the quotation lines
-- and the materials saved on an order line, so a production order could no longer find the stock it needs.
--
-- They are renamed here in one step instead of one table at a time from the engine: the triggers read a changed code as
-- one material taken out and another put in, and a composition and the lines that use it cannot be renamed one after the
-- other without doubling or dropping the materials of an open production order. While this function runs, those three
-- triggers stay quiet. Everywhere else they work as before.
--
-- No row changes when this is applied.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0586, the dry run first.
-- The engine that calls it does not publish while this is pending.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

drop trigger if exists trg_production_item_materials_edit on scm.production_order_items;
create trigger trg_production_item_materials_edit after update of qty, item_code, so_item_id on scm.production_order_items
  for each row
  when ((old.qty is distinct from new.qty or old.item_code is distinct from new.item_code or old.so_item_id is distinct from new.so_item_id)
    and current_setting('scm.renaming_code', true) is distinct from 'on')
  execute function scm.production_item_materials();

drop trigger if exists trg_production_item_share_basis on scm.production_order_items;
create trigger trg_production_item_share_basis before insert or update of qty, item_code, so_item_id on scm.production_order_items
  for each row
  when (current_setting('scm.renaming_code', true) is distinct from 'on')
  execute function scm.production_item_share_basis();

drop trigger if exists trg_sku_composition_materials on scm.sku_compositions;
create trigger trg_sku_composition_materials after insert or delete or update of qty, material_code on scm.sku_compositions
  for each row
  when (current_setting('scm.renaming_code', true) is distinct from 'on')
  execute function scm.production_composition_changed();

create or replace function scm.rename_production_code(p_company bigint, p_old text, p_new text) returns jsonb
language plpgsql set search_path = scm, pg_temp as $$
declare counts jsonb := '{}'::jsonb; n integer;
begin
  if p_company is null or coalesce(p_old, '') = '' or coalesce(p_new, '') = '' or p_old = p_new then
    raise exception 'rename_production_code needs a company and two different codes' using errcode = 'invalid_parameter_value';
  end if;
  perform set_config('scm.renaming_code', 'on', true);

  update scm.production_order_materials set item_code = p_new where company_id = p_company and item_code = p_old;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('production_order_materials.item_code', n);
  update scm.production_order_items set item_code = p_new where company_id = p_company and item_code = p_old and material_kind::text = 'mfg_product';
  get diagnostics n = row_count; counts := counts || jsonb_build_object('production_order_items.item_code', n);
  update scm.sku_compositions set sku_code = p_new where company_id = p_company and sku_code = p_old;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('sku_compositions.sku_code', n);
  update scm.sku_compositions set material_code = p_new where company_id = p_company and material_code = p_old;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('sku_compositions.material_code', n);
  update scm.so_line_materials set material_code = p_new where company_id = p_company and material_code = p_old;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('so_line_materials.material_code', n);
  update scm.reno_doc_lines set item_code = p_new where company_id = p_company and item_code = p_old;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('reno_doc_lines.item_code', n);

  perform set_config('scm.renaming_code', 'off', true);
  return counts;
end $$;
revoke all on function scm.rename_production_code(bigint, text, text) from public;
grant execute on function scm.rename_production_code(bigint, text, text) to service_role, pos_app, scm_engine;

notify pgrst, 'reload schema';
