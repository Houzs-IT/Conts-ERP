-- 0527_managed_unit_rent: a managed unit's rent and fee on the Unit report and its owner's statement (chew agreed on 21 Dec
-- 2026). A listing-management contract (a type with has_fixed_owner_amount) is let by the month to one tenant: it has the
-- rent (grr_amount, "Owner (RM)" on the Contract tab) and our fee %, but nothing said who collects the rent, so its month
-- read as reservations (none) less the unit's bills, and its owner's statement came out below zero. Two columns say it:
--
--   owner_contracts.rent_collected_by   'company': we collect the rent, and the owner is paid it less our fee and the costs
--                                       the owner bears. 'owner': the owner collects it and pays the bills, so only our fee
--                                       is income and the owner is paid nothing. Empty: not let by the month (every other
--                                       contract type), read as before.
--   owner_contracts.tenant_pays         when we collect: the bills the tenant pays, a comma list of electricity, water,
--                                       internet and sewerage. They are never deducted from the owner.
-- Both are set on the unit's Contract tab ("Rent collected by", "Bills the tenant pays"). The statement reads them from November
-- 2026 on, and a month whose income was locked before keeps its figures (functions/_lib/ownerStatement.ts unitForMonth).
--
-- The managed contracts there now are filled in from what the books show: where the unit's owner was paid out of the rent
-- (a payment on Long Term Income, 550-0060, since 1 Nov 2026) we collect it, and the tenant pays electricity and water;
-- on the others the owner does. Each is noted in the contract's history. Nothing else is written.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0527_managed_unit_rent, dry run
--   first. The code works before and after: until it is applied a managed unit reads as before.
-- REVERSAL (revert the code first; it reads the columns only once they are there):
--   select demo.drop_views();
--   alter table pos.owner_contracts drop column tenant_pays, drop column rent_collected_by;
--   select demo.sync();
--   (demo.owner_contracts, Demo mode's own table, keeps the two columns: sync never drops one, and nothing reads them there.)
-- GRANTS: none - a new column on an existing table keeps the table's grants.
set local search_path = pos;
set local lock_timeout = '5s';

alter table owner_contracts add column if not exists rent_collected_by text;
alter table owner_contracts add column if not exists tenant_pays text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'owner_contracts_rent_collected_by_check') then
    alter table owner_contracts add constraint owner_contracts_rent_collected_by_check check (rent_collected_by is null or rent_collected_by in ('company', 'owner'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'owner_contracts_tenant_pays_check') then
    alter table owner_contracts add constraint owner_contracts_tenant_pays_check check (tenant_pays is null
      or (rent_collected_by = 'company' and tenant_pays ~ '^(electricity|water|internet|sewerage)(,(electricity|water|internet|sewerage))*$'));
  end if;
end $$;

do $$
declare
  c record; n_company integer := 0; n_owner integer := 0;
begin
  for c in
    select k.id, k.unit_id, exists (
        select 1 from scm.journal_entry_lines l join scm.journal_entries j on j.id = l.journal_entry_id
         where j.company_id = 1 and j.posted and not coalesce(j.reversed, false) and j.reversed_by_je is null
           and j.source_type in ('PV', 'ACJ') and j.entry_date >= date '2026-11-01'
           and l.account_code = '550-0060' and l.unit_id::text = k.unit_id and coalesce(l.debit_sen, 0) > 0) as we_collect
      from owner_contracts k join contract_types t on t.code = k.contract_code
     where t.has_fixed_owner_amount and k.rent_collected_by is null
  loop
    update owner_contracts set rent_collected_by = case when c.we_collect then 'company' else 'owner' end,
           tenant_pays = case when c.we_collect then 'electricity,water' end
     where id = c.id;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Migration 0527', 'contract.update', 'owner_contracts', c.id,
       jsonb_build_object('rentCollectedBy', null, 'tenantPays', null)::text,
       jsonb_strip_nulls(jsonb_build_object('unitId', c.unit_id, 'rentCollectedBy', case when c.we_collect then 'company' else 'owner' end,
         'tenantPays', case when c.we_collect then 'electricity,water' end, 'reason', 'Who collects the rent, from the payments booked since November 2026'))::text,
       'system', to_char(clock_timestamp() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
    if c.we_collect then n_company := n_company + 1; else n_owner := n_owner + 1; end if;
  end loop;
  raise notice '0527: % managed contract(s): we collect the rent on %, the owner on %', n_company + n_owner, n_company, n_owner;
end $$;

-- Demo mode mirrors every pos column (0203): its views take the new ones.
select demo.sync();
