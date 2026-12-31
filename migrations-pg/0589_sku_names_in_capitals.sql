-- 0589_sku_names_in_capitals: every SKU name already in the catalogue goes to capital letters (CONTS-0159). Names saved from
-- now on are put in capitals by the engine (engine/backend/src/scm/routes/mfg-products.ts, scm/lib/one-shot-mint.ts).
--
-- What changes, company 1 only: scm.mfg_products.name, and updated_at of the same rows, where the name has a small letter.
-- What does not: product codes, descriptions, model names, and the names already kept on the lines of saved documents.
-- Each changed SKU is also noted for the IR CRM by the trigger of 0530, so the CRM takes the new names with the next saves.
--
-- COUNT FIRST (read only):
--   select count(*) from scm.mfg_products where company_id = 1 and name <> upper(name);
--
-- The names as they were are in backup.sku_names_0589, and it refuses to run when that is there. On an empty database it
-- does nothing.
--
-- REVERSAL, in one transaction (revert the code first). A name changed again since is left as it is:
--   update scm.mfg_products p set name = b.old_name, updated_at = now()
--     from backup.sku_names_0589 b where p.id::text = b.product_id and p.name = upper(b.old_name);
--   drop table backup.sku_names_0589;
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0589, the dry run first, right
--   after the merge: the release waits for it. A name typed before the new code is live stays as typed; the count above
--   finds it.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  kept int;
  changed int;
begin
  if to_regclass('backup.sku_names_0589') is not null then
    raise exception '0589: backup.sku_names_0589 is there already: it ran before. Nothing changed.';
  end if;
  if not exists (select 1 from mfg_products p where p.company_id = co and p.name <> upper(p.name)) then
    raise notice '0589: no SKU name has a small letter: nothing to do';
    return;
  end if;

  create schema if not exists backup;
  create table backup.sku_names_0589 (product_id text primary key, code text not null, old_name text not null);

  insert into backup.sku_names_0589 (product_id, code, old_name)
  select p.id::text, p.code, p.name from mfg_products p where p.company_id = co and p.name <> upper(p.name) for update;
  get diagnostics kept = row_count;

  update mfg_products p set name = upper(b.old_name), updated_at = now()
    from backup.sku_names_0589 b where p.id::text = b.product_id;
  get diagnostics changed = row_count;

  if changed <> kept then
    raise exception '0589: % names kept but % changed. Nothing changed.', kept, changed;
  end if;
  raise notice '0589: % SKU names put in capitals', changed;
end $$;
