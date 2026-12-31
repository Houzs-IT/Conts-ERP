-- REVERSAL (revert the code first): select demo.drop_views(); alter table scm.reno_doc_lines drop column if exists paint; select demo.sync();
-- A painting line on a quotation keeps the paint picked for it: the numbers typed and the tins. It is copied onto the
-- sales order line when the quotation is converted. Null on every other line.
-- APPLY before the engine code that reads it.
select demo.drop_views();
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.reno_doc_lines add column if not exists paint jsonb;

select demo.sync();
notify pgrst, 'reload schema';
