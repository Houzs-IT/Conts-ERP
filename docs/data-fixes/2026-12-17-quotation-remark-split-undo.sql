-- UNDO of the quotation remark split (migrations-pg/0496_quotation_remark_split.sql), ready to run, NOT applied. Kept here, not
-- in migrations-pg, so no migrate run picks it up by itself.
--
-- What it does, all or nothing: every line the split changed gets back the description and remark it had before, from
-- scm.data_fix_quote_remark_split. A line edited since the split (its description or remark is no longer what the split
-- left) is left as it is and named in a notice, so no later edit is lost. The kept copy is then dropped. Run again it
-- changes nothing.
--
-- APPLY (only if it has to be undone): copy this file into migrations-pg under the next free number, merge, then the
-- GitHub workflow "Apply migrations to production" with only=<that number>, dry run first.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  edited record;
  restored_lines int;
begin
  if to_regclass('scm.data_fix_quote_remark_split') is null then
    raise notice 'Quotation remark split undo: nothing to undo';
    return;
  end if;

  for edited in
    select k.quotation, k.description_after
    from scm.data_fix_quote_remark_split k
    join scm.reno_doc_lines l on l.id = k.line_id
    where l.description <> k.description_after or l.remark <> k.remark_after
  loop
    raise notice 'Left as edited since the split: % "%"', edited.quotation, edited.description_after;
  end loop;

  update scm.reno_doc_lines l
  set description = k.description_before, remark = k.remark_before, updated_at = now()
  from scm.data_fix_quote_remark_split k
  where l.id = k.line_id and l.description = k.description_after and l.remark = k.remark_after;
  get diagnostics restored_lines = row_count;

  drop table scm.data_fix_quote_remark_split;
  raise notice 'Quotation remark split undo: % lines back as they were', restored_lines;
end $$;
