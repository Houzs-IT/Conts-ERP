-- 0552_unit_contracts_for_the_books: the engine's view of each unit's contracts, so money received or paid for a unit is
-- kept on the account its contract gives (engine conts/unit-money.ts; chew agreed on it, 22 Dec 2026):
--   managed   a unit we only manage and let by the month: its tenant's rent, its owner's fee and the bills they pay back
--             are not our income, so they are kept on 405-0004 RENT COLLECTED FOR OWNERS;
--   lease     a unit we rent to let on (RTR): its tenant's rent waits on 471-0000 RENTAL RECEIVED IN ADVANCE;
--   let       a long-term unit: rent for another month than the one it came in waits there too;
--   (none)    any other contract, a share of the income.
-- Read-only, as the other conts_* views (0178): select for scm_engine and service_role only. No name of an owner or a
-- tenant, and no amount, is in it. Units for our own use (a showroom, a warehouse) are left out: nobody pays us for them.
-- Which contract a month is under is the engine's to work out, by the Unit report's rule (functions/_lib/ownerStatement.ts
-- unitForMonth; engine scm/shared/unit-money.ts contractIn).
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0552, dry run first.
-- REVERSAL: drop view public.conts_unit_contracts;
create or replace view public.conts_unit_contracts as
  select c.id, c.unit_id,
         case when t.has_fixed_owner_amount and c.rent_collected_by is not null then 'managed'
              when c.revenue_model = 'master_lease' then 'lease'
              when c.revenue_model = 'long_term' then 'let' end as kind,
         left(c.starts_on, 10) as starts_on, left(c.ends_on, 10) as ends_on,
         coalesce(u.contract_id = c.id, false) as is_current
    from pos.owner_contracts c
    join pos.units u on u.id = c.unit_id
    left join pos.contract_types t on t.code = c.contract_code
   where coalesce(u.purpose, 'rental') = 'rental';

revoke all on public.conts_unit_contracts from public, anon, authenticated;
grant select on public.conts_unit_contracts to scm_engine, service_role;
