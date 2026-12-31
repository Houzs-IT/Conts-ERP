-- Quotations are never deleted: undoes migration 0591. Every deleted quotation moves to Cancelled with its number, lines,
-- revisions and files, then the DELETED status and deleted_at go. Its audit row says it came from Draft, the only status
-- it could be deleted from, so Restore puts it back there, and names who deleted it as the reason.
--
-- The engine live before this change reads deleted_at only on a deleted quotation, and none is left, so this can run
-- before the new engine is out. In between, Delete is refused with an error and changes nothing.
-- RE-RUN: safe. With no deleted quotation it only drops the column.
--
-- REVERSAL: run the body of 0591_quotation_deleted.sql again, then, for the quotations this moved:
--   update scm.reno_quotations set status = 'DELETED', deleted_at = now() where status = 'CANCELLED' and id::text in
--     (select entity_id from scm.entity_audit_log where actor_name_snapshot = 'Data fix 0592');
--   delete from scm.entity_audit_log where actor_name_snapshot = 'Data fix 0592';
-- APPLY: staging from the branch, then production through "Apply migrations to production" with only=0592 after the
-- merge; the engine deploy refuses to publish while it is pending.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  moved int := 0;
begin
  if exists (select 1 from information_schema.columns
              where table_schema = 'scm' and table_name = 'reno_quotations' and column_name = 'deleted_at') then
    alter table reno_quotations drop constraint if exists reno_quotations_deleted_at_check;

    insert into entity_audit_log (company_id, entity_type, entity_id, entity_doc_no, action, actor_name_snapshot, field_changes, source, note)
    select q.company_id, 'reno_quotation', q.id::text, q.quote_no, 'STATUS', 'Data fix 0592',
           '[{"field": "status", "from": "DRAFT", "to": "CANCELLED"}]'::jsonb, 'migration',
           'Deleted' || coalesce(' by ' || nullif(trim(d.actor_name_snapshot), ''), '')
             || ' on ' || to_char(q.deleted_at at time zone 'Asia/Kuala_Lumpur', 'DD/MM/YYYY') || ', moved to Cancelled'
      from reno_quotations q
      left join lateral (
        select a.actor_name_snapshot from entity_audit_log a
         where a.entity_type = 'reno_quotation' and a.entity_id = q.id::text and a.action = 'DELETE'
         order by a.created_at desc limit 1) d on true
     where q.status = 'DELETED';

    update reno_quotations set status = 'CANCELLED', version = version + 1, updated_at = now() where status = 'DELETED';
    get diagnostics moved = row_count;
    alter table reno_quotations drop column deleted_at;
  end if;
  raise notice '0592: % deleted quotations moved to Cancelled', moved;
end $$;

alter table scm.reno_quotations drop constraint if exists reno_quotations_status_check;
alter table scm.reno_quotations add constraint reno_quotations_status_check
  check (status in ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'));
