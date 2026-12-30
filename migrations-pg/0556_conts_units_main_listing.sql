-- 0556_conts_units_main_listing: the engine's view of the Property OS units also says which unit a second listing is.
--
-- A unit can be let under two listings, the second a row of its own in pos.units with parent_unit_id. The Unit report
-- shows the two as one unit when they have one owner (functions/_lib/unitReport.ts secondListings), and so should the
-- engine's Receipts and payments (owner, 28 Dec 2026).
--   main_unit_code   on a second listing, the code of the unit it is, by that same rule; null on every other unit.
-- unit_code stays each listing's own. A column added at the end keeps create or replace view valid and keeps the grants
-- (0178: select for scm_engine and service_role only), as in 0350.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0556_conts_units_main_listing,
--   the dry run first.
-- REVERSAL (revert the code first): drop view public.conts_units; then recreate it as in 0350, grant select on it to
--   scm_engine, service_role, and notify pgrst, 'reload schema';

set local lock_timeout = '5s';

create or replace view public.conts_units as
  select u.id, p.name as building, u.unit_number, coalesce(nullif(btrim(u.unit_code), ''), u.unit_number) as unit_code,
         coalesce(nullif(btrim(m.unit_code), ''), m.unit_number) as main_unit_code
    from pos.units u
    join pos.properties p on p.id = u.property_id
    left join pos.units m on m.id = u.parent_unit_id and m.owner_id = u.owner_id;

notify pgrst, 'reload schema';
