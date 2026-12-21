-- REVERSAL: update scm.acc_item_group_accounts set sales_account = '550-0030' where company_id = 1 and group_code = 'AIRBNB' and updated_by = 'migration 0515';
--   An invoice booked meanwhile keeps its journal. A one-off change of production rows: once applied it moves to
--   docs/data-fixes.
-- 0515_airbnb_group_income_account: the AIRBNB item group's income goes to 504-0000 UNIT SET UP (ABNB), not to 550-0030
-- RENTAL REVENUE. The owner, 21 Dec 2026: "帮我改".
--
-- Why: a renovation invoice books its income by the product group of the contract's lines (acc/reno-ledger.ts,
-- acc/reno-accounts.ts). None of AIRBNB's sub-categories has an account of its own, so they use the group's, set on 10
-- Nov 2026 to the account that rent goes to. What they sell is the setting up of a unit (kitchenware, fixtures, signage)
-- on a renovation contract, which is Renovation's income, not Rental's. The sub-category for the same work under SERVICE
-- (AIRBNB_SETUP) is on 504-0000 already (0506).
--
-- What changes: that one sales account. The group's purchase and return accounts stay. No journal is written here.
--
-- On production on 21 Dec 2026 (read only): the group is on 550-0030, nothing was ever booked there, and three live
-- contracts have their price on lines of this group, none of them billed here yet. If the group is on another account by
-- then, the block stops and nothing changes. Run again after it is done, it does nothing.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  now_on text;
  n int;
begin
  select coalesce(btrim(g.sales_account), '') into now_on from acc_item_group_accounts g
   where g.company_id = co and g.group_code = 'AIRBNB' for update;
  if now_on is null then
    raise notice '0515: the AIRBNB item group has no accounts here (an empty database): nothing to do';
    return;
  end if;
  if now_on = '504-0000' then
    raise notice '0515: the AIRBNB item group is on 504-0000 already: nothing to do';
    return;
  end if;
  if now_on <> '550-0030' then
    raise exception '0515: the AIRBNB item group is on "%" now, not 550-0030: look at it first; nothing changed', now_on;
  end if;
  if not exists (select 1 from accounts a where a.company_id = co and a.account_code = '504-0000' and a.is_active)
     or exists (select 1 from accounts c where c.company_id = co and c.parent_code = '504-0000') then
    raise exception '0515: 504-0000 is not an account that can be booked to; nothing changed';
  end if;

  update acc_item_group_accounts set sales_account = '504-0000', updated_at = now(), updated_by = 'migration 0515'
   where company_id = co and group_code = 'AIRBNB' and btrim(sales_account) = '550-0030';
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception '0515: % rows would change, not 1; nothing changed', n;
  end if;
  raise notice '0515: the AIRBNB item group books its income to 504-0000';

  /* Booked by the old setting between the check above and this run: they stay where they are, for finance to move. */
  select count(distinct a.source_doc_no) into n from reno_revenue_allocations a
   where a.company_id = co and a.account_code = '550-0030' and a.source_type <> 'OPENING';
  if n > 0 then
    raise notice '0515: % renovation documents were booked to 550-0030 before this and stay there', n;
  end if;
end $$;
