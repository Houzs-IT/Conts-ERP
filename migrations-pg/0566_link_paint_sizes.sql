-- Links the tin sizes of one paint under one parent, so the lists show the paint once with its sizes inside.
-- Paint SKUs are raw materials coded PNT-(NIP|JOT|DUL)-<colour>-<size>L whose name ends in the same size. The parent takes
-- the code and name without the size. A paint whose sizes disagree on name, category or sub-category is left as it is and
-- counted in the notice. Codes, names, prices, stock and saved documents do not change. Running it again changes nothing.
-- Each linked SKU is queued once for the IR CRM (trigger of 0530 watches model_id).
--
-- APPLY: check the counts first with a dry run on a copy. The old one-SKU parents stay: the reversal needs them.
-- REVERSAL: update scm.mfg_products p set model_id = own.id, base_model = null, size_code = null, size_label = null from scm.product_models own where p.category_group = 'RAW' and p.code ~ '^PNT-(NIP|JOT|DUL)-.+-\d+(\.\d+)?L$' and p.base_model = regexp_replace(p.code, '-\d+(\.\d+)?L$', '') and own.company_id = p.company_id and own.model_code = p.code and own.category = p.category; then delete the parents no SKU uses.
set local lock_timeout = '5s';

create temp table paint_size on commit drop as
select sized.*, sized.sku_name = sized.paint_name || ' ' || sized.size_label as has_size_in_name
  from (
    select p.id, p.company_id, p.category, p.sub_category, p.name as sku_name,
           regexp_replace(p.code, '-\d+(\.\d+)?L$', '') as paint_code,
           substring(p.code from '-(\d+(?:\.\d+)?L)$') as size_label,
           left(p.name, greatest(length(p.name) - length(substring(p.code from '-(\d+(?:\.\d+)?L)$')) - 1, 0)) as paint_name
      from scm.mfg_products p
     where p.category_group = 'RAW' and p.code ~ '^PNT-(NIP|JOT|DUL)-.+-\d+(\.\d+)?L$'
  ) sized;

create temp table paint on commit drop as
select company_id, paint_code, min(paint_name) as paint_name, (array_agg(category))[1] as category
  from paint_size
 group by company_id, paint_code
having bool_and(has_size_in_name)
   and count(distinct paint_name) = 1
   and count(distinct category) = 1
   and count(distinct coalesce(sub_category, '')) = 1;

insert into scm.product_models (company_id, model_code, name, category)
select company_id, paint_code, paint_name, category from paint
on conflict (company_id, model_code, category) do nothing;

do $$
declare
  linked bigint;
  skipped bigint;
begin
  update scm.mfg_products p
     set model_id = parent.id, base_model = s.paint_code, size_code = s.size_label, size_label = s.size_label
    from paint_size s
    join paint on paint.company_id = s.company_id and paint.paint_code = s.paint_code
    join scm.product_models parent
      on parent.company_id = paint.company_id and parent.model_code = paint.paint_code and parent.category = paint.category
   where p.id = s.id
     and (p.model_id, p.base_model, p.size_code, p.size_label)
         is distinct from (parent.id, s.paint_code, s.size_label, s.size_label);
  get diagnostics linked = row_count;
  select count(distinct (s.company_id, s.paint_code)) into skipped
    from paint_size s left join paint on paint.company_id = s.company_id and paint.paint_code = s.paint_code
   where paint.paint_code is null;
  raise notice 'paint sizes linked: %, paints left alone because their sizes disagree: %', linked, skipped;
end $$;

select demo.sync();
