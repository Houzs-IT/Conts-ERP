-- One row per item on the SKU lists: the sizes of one paint share a parent (scm.product_models) and list as one item.
--   scm.sku_item_key      the item a SKU belongs to: its parent when it is a raw material with a size, else the SKU itself.
--   scm.sku_item_name     a SKU's name without its size.
--   scm.v_sku_items       every SKU with its item, for a screen that holds SKU codes already (the stock take sheet).
--   scm.sku_item_page     one page of items for the SKU list filters, with the SKU codes of each and the totals. Search,
--                         sub-category and branding choose the items; an item found that way lists all its sizes.
-- Reads only: no row changes. The engine calls sku_item_page only for ?groupBy=item, so older engine code is unaffected.
--
-- APPLY: before the engine code that asks for groupBy=item.
-- REVERSAL (after 0568 is reversed): drop view scm.v_sku_items; drop function scm.sku_item_page(bigint, text, boolean, text[], text, text, text, text, boolean, text[], text, int, int); drop function scm.sku_item_key(text, text, text, uuid, text); drop function scm.sku_item_name(text, text);
set local lock_timeout = '5s';

create or replace function scm.sku_item_key(p_id text, p_category_group text, p_size_label text, p_model_id uuid, p_base_model text)
returns text language sql immutable parallel safe as $$
  select case when p_category_group = 'RAW' and p_size_label <> '' and p_base_model <> '' and p_model_id is not null
    then p_model_id::text else p_id end
$$;

create or replace function scm.sku_item_name(p_name text, p_size_label text)
returns text language sql immutable parallel safe as $$
  select case when right(p_name, length(p_size_label) + 1) = ' ' || p_size_label
    then left(p_name, length(p_name) - length(p_size_label) - 1) else p_name end
$$;

create or replace view scm.v_sku_items as
select p.company_id, p.code, p.name, p.status::text as status, p.size_label, sku.item_key,
       case when sku.item_key <> p.id then p.base_model end as parent_code,
       case when sku.item_key <> p.id then scm.sku_item_name(p.name, p.size_label) end as parent_name
  from scm.mfg_products p
 cross join lateral (select scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) as item_key) sku;

create or replace function scm.sku_item_page(
  p_company_id bigint,
  p_side text,
  p_all_statuses boolean,
  p_categories text[],
  p_group text,
  p_sub text,
  p_branding text,
  p_search text,
  p_search_brand boolean,
  p_search_codes text[],
  p_sort text,
  p_limit int,
  p_offset int
) returns table (item_key text, parent_code text, parent_name text, codes text[], item_total bigint, sku_total bigint)
language sql stable set search_path = scm, public, extensions, pg_temp as $$
  with visible as (
    select p.code, p.name, p.base_model, p.size_label, p.base_price_sen,
           scm.sku_item_key(p.id, p.category_group, p.size_label, p.model_id, p.base_model) as item_key, p.id,
           (p_sub is null or p.sub_category = p_sub)
           and (p_branding is null or (p_branding = 'none' and p.company_side is null) or p.company_side = p_branding)
           and (p_search is null
             or p.code ilike '%' || p_search || '%' or p.name ilike '%' || p_search || '%'
             or p.description ilike '%' || p_search || '%' or p.barcode ilike '%' || p_search || '%'
             or (p_search_brand and p.branding ilike '%' || p_search || '%')
             or p.code = any (p_search_codes)) as is_match
      from scm.mfg_products p
     where p.company_id = p_company_id
       and (p_all_statuses or p.status = 'ACTIVE')
       and (p_side is null or p.company_side is null or p.company_side = p_side)
       and (p_categories is null or p.category::text = any (p_categories))
       and (p_group is null or p.category_group = p_group)
  ), item as (
    select v.item_key,
           min(v.base_model) filter (where v.item_key <> v.id) as parent_code,
           min(scm.sku_item_name(v.name, v.size_label)) filter (where v.item_key <> v.id) as parent_name,
           array_agg(v.code order by substring(v.size_label from '^\d+(?:\.\d+)?')::numeric nulls last, v.code) as codes,
           min(v.code) as first_code, min(v.name) as first_name, max(v.base_price_sen) as top_price_sen
      from visible v
     group by v.item_key
    having bool_or(coalesce(v.is_match, false))
  )
  select i.item_key, i.parent_code, i.parent_name, i.codes,
         count(*) over (), (sum(cardinality(i.codes)) over ())::bigint
    from item i
   order by case when p_sort = 'name' then i.first_name end,
            case when p_sort = 'base_price_sen' then i.top_price_sen end desc nulls last,
            i.first_code, i.item_key
   limit p_limit offset p_offset
$$;

alter view scm.v_sku_items owner to scm_engine;
revoke all on scm.v_sku_items from public, anon, authenticated;
grant select on scm.v_sku_items to service_role, pos_app;
alter function scm.sku_item_key(text, text, text, uuid, text) owner to scm_engine;
alter function scm.sku_item_name(text, text) owner to scm_engine;
alter function scm.sku_item_page(bigint, text, boolean, text[], text, text, text, text, boolean, text[], text, int, int) owner to scm_engine;
revoke all on function scm.sku_item_key(text, text, text, uuid, text) from public, anon, authenticated;
revoke all on function scm.sku_item_name(text, text) from public, anon, authenticated;
revoke all on function scm.sku_item_page(bigint, text, boolean, text[], text, text, text, text, boolean, text[], text, int, int) from public, anon, authenticated;
grant execute on function scm.sku_item_key(text, text, text, uuid, text) to service_role, pos_app;
grant execute on function scm.sku_item_name(text, text) to service_role, pos_app;
grant execute on function scm.sku_item_page(bigint, text, boolean, text[], text, text, text, text, boolean, text[], text, int, int) to service_role, pos_app;

notify pgrst, 'reload schema';
select demo.sync();
