-- UNDO of data fix 0458 (Package D trackers and October 2026 statements), ready to run, NOT applied. Kept here, not in
-- migrations-pg, so no migrate run picks it up by itself (finance, 9 Dec 2026: "Add the undo script first").
--
-- What it does, all or nothing:
--   1. Every October statement 0458 changed is put back from the copy 0458 kept in its history line ("Data fix 0458",
--      statement.update): each unit's operator share, top-up, guarantee, payout before O2 and net payout; each line's
--      amount and order; the "GRR top-up" lines 0458 added are deleted; the statement's totals. State, finalised and
--      sent dates are left as they are.
--   2. grr_history and grr_units (0457) are emptied: the engine then reads the guarantee year from the statements and
--      the contracts again, as before 0458. (Revert the code first if the monthly rule itself is to go.)
-- One history line per statement ("Data fix 0458 undone", statement.update) with the statement as it was before the undo.
--
-- Pre-checks: each statement's net payout is still the one 0458 left (its after_state), so nothing since is lost; a
-- statement already back at its copy counts as done. Anything else stops it with nothing changed. Run again it changes
-- nothing. Tested in CI: scripts/api-checks/grr-trackers.mjs applies 0458 to its own rows, undoes it, and checks the
-- statement is exactly as before.
--
-- APPLY (only if it has to be undone): copy this file into migrations-pg under the next free number (e.g.
-- 0459_undo_0458.sql), merge, then the GitHub workflow "Apply migrations to production" with only=<that number>, dry
-- run first. Afterwards move the file back here with a note, as for 0456.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  a record;
  s record;
  before jsonb;
  copy jsonb;
  t record;
  todo int := 0;
  done_already int := 0;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  -- The newest 0458 copy of each statement.
  create temp table undo_0458 on commit drop as
    select distinct on (entity_id) entity_id as sid, before_state::jsonb as copy, after_state::jsonb as after
      from audit_log where actor_label = 'Data fix 0458' and action = 'statement.update' and entity_table = 'owner_statements'
     order by entity_id, occurred_at desc;
  if not exists (select 1 from undo_0458) then
    raise notice '0458 undo: 0458 changed no statement here';
  end if;

  for a in select * from undo_0458 loop
    select * into s from owner_statements where id = a.sid for update;
    if not found then raise exception '0458 undo: statement % is not here', a.sid; end if;
    if s.net_payout = (a.copy->'statement'->>'net_payout')::int
       and not exists (select 1 from statement_lines l where l.statement_id = a.sid
                        and l.id not in (select x->>'id' from jsonb_array_elements(a.copy->'lines') x)) then
      done_already := done_already + 1;
    elsif s.net_payout = (a.after->>'net_payout')::int then
      todo := todo + 1;
    else
      raise exception '0458 undo: statement % net is RM %, neither what 0458 left (RM %) nor its copy (RM %): changed since, put back by hand',
        a.sid, s.net_payout / 100.0, (a.after->>'net_payout')::int / 100.0, (a.copy->'statement'->>'net_payout')::int / 100.0;
    end if;
  end loop;

  if todo > 0 then
    for a in select * from undo_0458 loop
      select * into s from owner_statements where id = a.sid;
      continue when s.net_payout <> (a.after->>'net_payout')::int;
      before := jsonb_build_object('statement', to_jsonb(s),
        'units', (select jsonb_agg(to_jsonb(x)) from statement_units x where x.statement_id = a.sid),
        'lines', (select jsonb_agg(to_jsonb(x) order by x.sort_order) from statement_lines x where x.statement_id = a.sid));
      copy := a.copy;
      -- The lines 0458 added go; the others take back their amount and order.
      delete from statement_lines l where l.statement_id = a.sid and l.id not in (select x->>'id' from jsonb_array_elements(copy->'lines') x);
      update statement_lines l set amount = (x->>'amount')::int, sort_order = (x->>'sort_order')::int
        from jsonb_array_elements(copy->'lines') x where l.id = x->>'id' and l.statement_id = a.sid;
      update statement_units u set operator_share = (x->>'operator_share')::int, top_up = (x->>'top_up')::int, guarantee = (x->>'guarantee')::int,
          payout_before_adjustments = (x->>'payout_before_adjustments')::int, net_payout = (x->>'net_payout')::int
        from jsonb_array_elements(copy->'units') x where u.id = x->>'id' and u.statement_id = a.sid;
      update owner_statements set gross_booking_value = (copy->'statement'->>'gross_booking_value')::int,
          management_fee = (copy->'statement'->>'management_fee')::int, expenses_total = (copy->'statement'->>'expenses_total')::int,
          adjustments_total = (copy->'statement'->>'adjustments_total')::int, net_payout = (copy->'statement'->>'net_payout')::int
        where id = a.sid;
      select coalesce(sum(amount), 0) as net into t from statement_lines where statement_id = a.sid;
      if t.net <> (copy->'statement'->>'net_payout')::int then
        raise exception '0458 undo: statement % lines add up to RM %, not its copy''s RM %', a.sid, t.net / 100.0, (copy->'statement'->>'net_payout')::int / 100.0;
      end if;
      insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
        (null, 'Data fix 0458 undone', 'statement.update', 'owner_statements', a.sid, before::text,
         jsonb_build_object('net_payout', t.net, 'reason', 'Undo of data fix 0458: the statement as before it')::text, 'system', stamp);
    end loop;
  end if;

  delete from grr_history;
  delete from grr_units;
  raise notice '0458 undo: % statements put back (% already were); grr_history and grr_units emptied', todo, done_already;
end $$;
