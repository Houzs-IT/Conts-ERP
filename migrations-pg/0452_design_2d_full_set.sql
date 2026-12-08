-- REVERSAL: alter table public.project_design_files drop column starts_set;
-- Beta Drawings: a 2D upload can be a new full set. Until now every sheet upload was laid over the set before it by
-- sheet name, so a redrawn PDF whose pages carry a new date in their names kept every old page too (2D V2 showed 30
-- sheets, 15 old and 15 new, and its download held both). A version with starts_set = true begins the set again: only
-- its own sheets are in it, and the older versions keep theirs.
-- Additive only: existing rows default to false and read as before.
--
-- APPLY: by hand, staging first, then production (node scripts/migrate-pg.mjs --env-file=<file>, dry-run first).
set local search_path = public, extensions;
set local lock_timeout = '5s';

alter table public.project_design_files add column if not exists starts_set boolean not null default false;
