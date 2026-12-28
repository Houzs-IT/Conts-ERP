-- 0557_conts_own_use_units: the engine's view of the showrooms and warehouses and which business uses each, so what one
-- costs is booked to the team that uses it (engine conts/own-use.ts; chew agreed on it, 22 Dec 2026).
--   id        the unit, one that is not for rent (Property OS, Units › Purpose), by the same condition as the Unit report's
--             Own use (functions/_lib/unitReport.ts nonRentalUnits);
--   used_by   the_conts, dream_crafter, inhouse_reno, or null when nobody is named (Units › Used by). Which of them is a
--             team of its own in the books is the engine's to say.
-- Read-only, as the other conts_* views (0178): select for scm_engine and service_role only.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0557_conts_own_use_units, the
--   dry run first.
-- REVERSAL (revert the code first): drop view public.conts_own_use_units;
set local lock_timeout = '5s';

create or replace view public.conts_own_use_units as
  select u.id, u.used_by from pos.units u where u.purpose is not null and u.purpose <> 'rental';

revoke all on public.conts_own_use_units from public, anon, authenticated;
grant select on public.conts_own_use_units to scm_engine, service_role;
notify pgrst, 'reload schema';
