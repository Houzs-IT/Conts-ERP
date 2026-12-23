-- APPLIED to production on 19 Dec 2026 (15:14 Malaysian time) as migration 0506_reno_income_accounts
-- (migrate-production.yml, --only=0506_reno_income_accounts, the dry run first, which had it as the only one pending),
-- after #1832 was merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations
-- keeps its row. The run ended green ("Applied 1."): "0506: income account set on 58 product sub-categories". The engine
-- was deployed again after it (deploy-engine-production.yml, part=both, green).
-- Confirmed before it ran: the owner, 19 Dec 2026, "要，绑好进账" to the table below, then "合并" to the pull request.
-- Checked after (read only): the 58 rows are the table's, account by account; the 19 sub-categories bound before are as
-- they were; no purchase account was written. The six invoices were then booked on Accounting > Self-check, the smallest
-- first, and the rest once its journal was checked. Each journal is the one worked out beforehand on a copy, to the sen,
-- and no renovation invoice is left out of the books.
-- REVERSAL: delete from scm.acc_sub_category_accounts where company_id = 1 and updated_by = 'migration 0506';
--   An invoice booked meanwhile keeps its journal. A one-off change of production rows: once applied it moves to
--   docs/data-fixes.
-- 0506_reno_income_accounts: the income account of the 58 renovation product sub-categories that had none. The owner, 19
-- Dec 2026: "要，绑好进账", to the table below.
--
-- Why: a renovation invoice books its income by the product sub-category of the contract's lines
-- (acc/reno-ledger.ts, acc/reno-accounts.ts). A sub-category with no account of its own uses its group's; with neither,
-- the invoice is refused by name and stays out of the books. FURNITURE, LIGHTING, RAW, AIRBNB, CLEANING and 19
-- sub-categories were given theirs on 10 to 26 Nov 2026. WORKS, SERVICE, APPLIANCE, SOFT and the rest of BUILTIN never
-- were, and every live contract has lines in them. So none of the six renovation invoices raised here since 16 Nov 2026 is
-- in the books.
--
-- The accounts, by the names in the chart:
--   501-0020 FIXTURE - ELECTRICAL RENO        Electrical
--   501-0030 FIXTURE - CEILING RENO           Plaster ceiling
--   501-0010 FIXTURE - WALL RENO              Painting, textured painting, partition, masonry / tiling, feature wall
--   501-0050 FIXTURE - OTHERS                 the other Works: glass, door, flooring, grill, hacking, plumbing,
--                                             protection, tinted, waterproofing
--   504-0000 UNIT SET UP (ABNB)               Airbnb setup
--   505-0000 PROJECT MANAGEMENT FEE & OTHERS  the other Service
--   502-0050 CARPENTRY - OTHERS               the Built-in ones that had none
--   503-0000 RENO - FURNITURE & FITTINGS      Appliances, Soft furnishing
--
-- What changes: the sales account of these 58 alone. Their purchase side stays blank, so a supplier's bill books as it
-- did. No journal is written here: the six are booked one by one on Accounting > Self-check once this is in.
--
-- On production on 19 Dec 2026 (read only): none of the 58 has a row, the eight accounts are active with none under
-- them, and each of the five groups' sub-categories is in the table or has its account. If any of that is no longer so,
-- the block stops and nothing changes. Run again after it is done, it does nothing.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  n int;
  bad text;
begin
  create temp table k0506 (group_code text not null, code text primary key, sales_account text not null) on commit drop;
  insert into k0506 values
    ('WORKS', 'ELECTRICAL', '501-0020'),
    ('WORKS', 'PLASTER_CEILING', '501-0030'),
    ('WORKS', 'PAINTING', '501-0010'),
    ('WORKS', 'TEXTURED_PAINTING', '501-0010'),
    ('WORKS', 'PARTITION', '501-0010'),
    ('WORKS', 'MASONRY_TILING', '501-0010'),
    ('WORKS', 'FEATURE_WALL', '501-0010'),
    ('WORKS', 'ALUMINIUM_GLASS', '501-0050'),
    ('WORKS', 'DOOR', '501-0050'),
    ('WORKS', 'FLOORING', '501-0050'),
    ('WORKS', 'GRILL', '501-0050'),
    ('WORKS', 'HACKING', '501-0050'),
    ('WORKS', 'PLUMBING', '501-0050'),
    ('WORKS', 'PROTECTION', '501-0050'),
    ('WORKS', 'TINTED', '501-0050'),
    ('WORKS', 'WATERPROOFING', '501-0050'),
    ('SERVICE', 'AIRBNB_SETUP', '504-0000'),
    ('SERVICE', 'AIRCON_INSTALL', '505-0000'),
    ('SERVICE', 'CLEANING', '505-0000'),
    ('SERVICE', 'DEFECT_CHECK', '505-0000'),
    ('SERVICE', 'DELIVERY', '505-0000'),
    ('SERVICE', 'DESIGN', '505-0000'),
    ('SERVICE', 'INSTALLATION', '505-0000'),
    ('SERVICE', 'PHOTOSHOOT', '505-0000'),
    ('SERVICE', 'PROJECT_MGMT', '505-0000'),
    ('SERVICE', 'SIGNBOARD', '505-0000'),
    ('SERVICE', 'STYLING', '505-0000'),
    ('APPLIANCE', 'AIRCON_UNIT', '503-0000'),
    ('APPLIANCE', 'FRIDGE', '503-0000'),
    ('APPLIANCE', 'HOOD_HOB', '503-0000'),
    ('APPLIANCE', 'SMALL_APPLIANCE', '503-0000'),
    ('APPLIANCE', 'TV', '503-0000'),
    ('APPLIANCE', 'WASHER', '503-0000'),
    ('APPLIANCE', 'WATER_HEATER', '503-0000'),
    ('SOFT', 'AMENITIES', '503-0000'),
    ('SOFT', 'BED_LINEN', '503-0000'),
    ('SOFT', 'CARPET', '503-0000'),
    ('SOFT', 'CURTAIN_BLINDS', '503-0000'),
    ('SOFT', 'DECORATION', '503-0000'),
    ('SOFT', 'DIFFUSER', '503-0000'),
    ('SOFT', 'TOWEL_BATH', '503-0000'),
    ('BUILTIN', 'ACCESORIES', '502-0050'),
    ('BUILTIN', 'ALUMINIUM_LED_CASING_ONLY', '502-0050'),
    ('BUILTIN', 'BEDHEAD', '502-0050'),
    ('BUILTIN', 'DISH_RACK', '502-0050'),
    ('BUILTIN', 'END_PANEL_PC', '502-0050'),
    ('BUILTIN', 'ISLAND_BACK_PANEL', '502-0050'),
    ('BUILTIN', 'ISLAND_CABINET', '502-0050'),
    ('BUILTIN', 'PLYWOOD_CURVE_PANEL_TALL_UNIT', '502-0050'),
    ('BUILTIN', 'PLYWOOD_CURVE_PANEL_WALL_BASE_UNIT', '502-0050'),
    ('BUILTIN', 'PULL_OUT_COMPARTMENT_TV_CONSOLE', '502-0050'),
    ('BUILTIN', 'PVC_FOAM_BOARD', '502-0050'),
    ('BUILTIN', 'QUARTZ_STONE_BACKSPLASH', '502-0050'),
    ('BUILTIN', 'SINTERED_STONE_BACKSPLASH', '502-0050'),
    ('BUILTIN', 'SINTERED_STONE_TABLE_TOP', '502-0050'),
    ('BUILTIN', 'SOFT_CLOSE_DRAWER', '502-0050'),
    ('BUILTIN', 'TV_BACK_PANEL', '502-0050'),
    ('BUILTIN', 'UNDERMOUTH_SOFT_CLOSE_DRAWER', '502-0050');

  if not exists (select 1 from accounts a join k0506 k on k.sales_account = a.account_code where a.company_id = co) then
    raise notice '0506: none of the income accounts is here (an empty database): nothing to do';
    return;
  end if;

  select string_agg(distinct k.sales_account, ', ' order by k.sales_account) into bad from k0506 k
   where not exists (select 1 from accounts a where a.company_id = co and a.account_code = k.sales_account and a.is_active)
      or exists (select 1 from accounts c where c.company_id = co and c.parent_code = k.sales_account);
  if bad is not null then
    raise exception '0506: % is not an account that can be booked to; nothing changed', bad;
  end if;

  select string_agg(k.group_code || ' / ' || k.code, ', ' order by k.group_code, k.code) into bad from k0506 k
   where not exists (select 1 from product_sub_categories s where s.code = k.code and s.group_code = k.group_code);
  if bad is not null then
    raise exception '0506: % is not a product sub-category; nothing changed', bad;
  end if;

  select string_agg(k.code || ' has ' || b.sales_account, ', ' order by k.code) into bad
    from k0506 k join acc_sub_category_accounts b on b.company_id = co and b.sub_category_code = k.code
   where coalesce(btrim(b.sales_account), '') not in ('', k.sales_account);
  if bad is not null then
    raise exception '0506: % already; look at it first; nothing changed', bad;
  end if;

  /* One added to the five groups since: an invoice with it would still be refused. */
  select string_agg(s.group_code || ' / ' || s.code, ', ' order by s.group_code, s.code) into bad from product_sub_categories s
   where s.group_code in ('WORKS', 'SERVICE', 'APPLIANCE', 'SOFT', 'BUILTIN')
     and not exists (select 1 from k0506 k where k.code = s.code)
     and not exists (select 1 from acc_sub_category_accounts b where b.company_id = co and b.sub_category_code = s.code and coalesce(btrim(b.sales_account), '') <> '')
     and not exists (select 1 from acc_item_group_accounts g where g.company_id = co and g.group_code = s.group_code and coalesce(btrim(g.sales_account), '') <> '');
  if bad is not null then
    raise exception '0506: % has no income account and is not in the table; nothing changed', bad;
  end if;

  insert into acc_sub_category_accounts as b (company_id, sub_category_code, sales_account, updated_at, updated_by)
  select co, k.code, k.sales_account, now(), 'migration 0506' from k0506 k
  on conflict (company_id, sub_category_code) do update
     set sales_account = excluded.sales_account, updated_at = excluded.updated_at, updated_by = excluded.updated_by
   where coalesce(btrim(b.sales_account), '') = '';
  get diagnostics n = row_count;
  if n = 0 then
    raise notice '0506: the 58 sub-categories have these income accounts already: nothing to do';
  else
    raise notice '0506: income account set on % product sub-categories', n;
  end if;
end $$;
