-- APPLIED to production on 7 Dec 2026 (20:21 Malaysian time) as migration 0450e (migrate-production.yml,
-- --only=0450e, the dry run first), after #1599 was merged. Kept here, not in migrations-pg: a one-off change of
-- production rows; public.pos_migrations keeps its row. That run then stopped at 0451 ("edited after it ran"), not part
-- of this fix. It said: "0450e: deleted the November 2026 draft of 8TH-A2907's owner (RM 2,420.00, made on
-- 13 Nov 2026) with its 2 lines and 1 unit row".
-- Checked after (read only): the draft c59886df-c811-40a3-bd65-00ed29710bb7, its lines and its unit row are gone. Its
-- history line ("Data fix 0450e", statement.delete) holds the draft as it was (provisional, net RM 2,420.00) with its
-- 2 lines and 1 unit row. The 13 Nov Basic clean (expense b353bd96-2cb7-4b8e-a6e1-3115d2411065, RM 80.00) is still
-- there. The owner's statements are now May and June 2026 paid and October final, each RM 2,500.00. The live
-- Statements list for November 2026 has 101 statements, none of them this owner's.
--
-- 0450e_a2907_nov_draft_delete: the November 2026 draft statement of 8TH-A2907's owner, made on 13 Nov 2026 while the
-- long-term let still ran, is deleted. chew, 7 Dec 2026: "删掉".
--
-- 0450d ended the let on 31 Jul 2026, not renewed, so the owner has nothing in November 2026: no rent, and a long-term
-- let's costs are the company's. Generating a month builds statements only for owners with something in it, so this
-- draft would never be made again and would have stayed at its old figures:
--   c59886df-c811-40a3-bd65-00ed29710bb7, provisional, 1 to 30 Nov 2026, generated on 13 Nov 2026 (Chew), owner
--   wb-owner-c346e90ba24b2f86: Gross Income RM 2,500.00 (8TH STELLAR A2907 monthly rent), Basic clean -RM 80.00
--   (13 Nov), net RM 2,420.00. Two lines and one unit row; no payout, no document, no owner adjustment.
-- Its lines and unit row go with it (on delete cascade). The clean itself (expense b353bd96-2cb7-4b8e-a6e1-3115d2411065)
-- stays as it is; only the draft's line for it goes. A history line keeps a full copy of the draft, its lines and its
-- unit row.
--
-- Pre-checks: the draft is there, still provisional and as checked on 7 Dec 2026 (its figures, when it was made, two
-- lines, one unit row), with no payout, document or owner adjustment, and 8TH-A2907's contract ended on 31 Jul 2026,
-- not renewed (0450d). Not there (an empty database, or deleted already): nothing to do. Anything else stops it with
-- nothing changed.
--
-- Numbered 0450e, not 0453: every migrate run stops at 0451 (edited after it ran), and a file sorted before it still
-- applies, as 0450a to 0450d did; the run then ends red at 0451.
--
-- REVERSAL: none automatic. The history line ("Data fix 0450e", statement.delete) holds the draft, its lines and its
-- unit row as they were, to insert again if ever needed.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450e, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  s record;
  sid constant text := 'c59886df-c811-40a3-bd65-00ed29710bb7';
  copy jsonb;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into s from owner_statements where id = sid for update;
  if not found then
    raise notice '0450e: the November draft of 8TH-A2907''s owner is not here (an empty database, or deleted already): nothing to do';
    return;
  end if;

  -- As checked on 7 Dec 2026.
  if s.owner_id is distinct from 'wb-owner-c346e90ba24b2f86' or s.state is distinct from 'provisional' or left(s.period_start::text, 10) is distinct from '2026-11-01'
     or s.gross_booking_value is distinct from 250000 or s.management_fee is distinct from 0 or s.expenses_total is distinct from 8000
     or s.adjustments_total is distinct from 0 or s.net_payout is distinct from 242000 or s.generated_at::text is distinct from '2026-11-13T03:00:45.439Z' then
    raise exception '0450e: the November draft is not as checked on 7 Dec 2026: owner %, state %, from %, gross %, costs %, net %, made %',
      s.owner_id, s.state, s.period_start, s.gross_booking_value, s.expenses_total, s.net_payout, s.generated_at;
  end if;
  if (select count(*) from statement_lines where statement_id = sid) <> 2 or (select count(*) from statement_units where statement_id = sid) <> 1 then
    raise exception '0450e: the November draft no longer has its two lines and one unit row';
  end if;
  if exists (select 1 from payouts where statement_id = sid) then raise exception '0450e: the November draft has a payout'; end if;
  if exists (select 1 from documents where statement_id = sid) then raise exception '0450e: the November draft has a document'; end if;
  if exists (select 1 from owner_adjustments where statement_id = sid) then raise exception '0450e: the November draft carries an owner adjustment'; end if;
  if not exists (select 1 from owner_contracts c join units u on u.contract_id = c.id
                  where u.id = 'wb-unit-8th-a2907' and c.id = 'wb-contract-8th-a2907' and left(c.ends_on, 10) = '2026-07-31' and c.not_renewed = 1) then
    raise exception '0450e: 8TH-A2907''s contract has not ended on 31 Jul 2026, not renewed (0450d)';
  end if;

  copy := jsonb_build_object('statement', to_jsonb(s),
    'lines', (select jsonb_agg(to_jsonb(l) order by l.sort_order) from statement_lines l where l.statement_id = sid),
    'units', (select jsonb_agg(to_jsonb(u)) from statement_units u where u.statement_id = sid));
  -- Its lines and unit row go with it (on delete cascade).
  delete from owner_statements where id = sid;
  insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
    (null, 'Data fix 0450e', 'statement.delete', 'owner_statements', sid, copy::text,
     jsonb_build_object('deleted', true, 'reason', '8TH-A2907''s long-term let ended on 31 Jul 2026, not renewed: nothing in November 2026')::text,
     'system', stamp);
  raise notice '0450e: deleted the November 2026 draft of 8TH-A2907''s owner (RM 2,420.00, made on 13 Nov 2026) with its 2 lines and 1 unit row';
end $$;
