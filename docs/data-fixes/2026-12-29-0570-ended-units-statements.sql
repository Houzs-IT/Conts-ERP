-- APPLIED to production on 29 Dec 2026 (14:48 Malaysian time) as migration 0570_ended_units_statements
-- (migrate-production.yml, --only=0570_ended_units_statements, the dry run first), after #2174 was merged. Kept here, not in
-- migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. November was then recorded in
-- the books again from its Unit report (14:49). Checked the same afternoon (read only): the owners' share invoice of
-- November is down by the two units' lines and by nothing else, keeps its number and its day, and reads PAID; every other
-- owner's statement from September, every other lock and every owner adjustment is as it was; the Unit report lists neither
-- unit from October.
-- 0570_ended_units_statements: two units the company no longer runs still have statements for months after their contracts
-- ended, made of nothing but the contract's monthly minimum, which was never paid.
-- chew, 29 Dec 2026, asked whether the company still runs them: "都没有做了" (neither, any more).
--
-- Both are blocked, with no guest since their contracts ended. A share with a monthly minimum (PS GRR) pays it for every day
-- it applies, guests or not, and neither contract said until when, so each later month came to the minimum and nothing else.
-- Both contracts were ended on the Contract tab the same day ("Contract ends" and "Minimum applies until": the last month
-- the owner was paid for), and the Unit report has not listed the units after that since. The statements made before stay:
-- a month's are built only for owners with something in it, so these would never be made again (as 0450e and 0450g found).
--
-- What changes, for the owner of each unit, who has no other:
--   1. The October and November 2026 statements, final and never sent, and the December draft go, each with its one line
--      (the minimum's top-up) and its one unit row. History: statement.delete, with a full copy.
--   2. The unit's October and November locks go, six a month, which keep nothing. History: owner_report.unlock, one each.
-- What does not:
--   The contracts, and every month up to their end.
--   The books: November's invoice of the owners' shares keeps a line for each of the two until the month is recorded again
--     (Unit report, November, Record in the books). The invoice keeps its number; its entry is taken back on its own day
--     and booked again without them. October and before are in AutoCount, which has nothing for either.
--
-- It stops, and nothing changes, unless all is as it was on 29 Dec 2026: the contracts ended as above; the six statements as
-- they were made, with no payout, document or owner adjustment; the 24 locks, with nothing posted from them; no later month
-- locked or final; and no voucher that pays either owner. Gone already, or an empty database: nothing to do.
--
-- REVERSAL: none automatic. The history lines ("Data fix 0570") keep a full copy of each statement, its line and its row,
-- and of each lock.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0570_ended_units_statements, the
--   dry run first; then Record in the books on November's Unit report.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  reason constant text := 'The company no longer runs the unit: its contract, and the monthly minimum with it, ended before this month';
  stamp constant text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  -- The units, by the md5 of their ids, and the day each contract ended.
  ended constant jsonb := '{"6a96dc8066d97956beaffc1b8931771d": "2026-08-31", "feab4d63d1814d7ec6e530cde2cd8a24": "2026-05-31"}';
  -- What the locks of a month with nothing in it keep.
  empty constant jsonb := '{"income": {"rent": null, "stays": []}, "cleaning": {"costs": []}, "utilities": {"costs": []}, "additional": {"costs": []},
    "misc": {"misc": {"exact": 0, "amount": 0, "occupancy": 0}}, "o2": {"adjustments": []}}';
  sids constant text[] := array['a6345131-7a48-4a17-818d-757ded13538b', '70916c75-0162-46e2-9f1f-b5a7f3fb5aba', '3fbc2b29-28a2-495b-8f90-6ba26f44063f',
    'a4e948f2-c6f5-4887-aad9-659494444059', '80e00ae9-2fce-4900-a120-ea652dc0f01a', '5904cbe5-89d2-4fe7-9ce4-2f97dffc750a'];
  uids text[];
  u record;
  s record;
  w record;
  k record;
  copy jsonb;
  found_statements int;
  found_locks int;
  owed bigint;
begin
  select array_agg(x.id) into uids from units x where ended ? md5(x.id);
  select count(*) into found_statements from owner_statements where id = any (sids);
  select count(*) into found_locks from owner_report_locks where unit_id = any (uids) and month in ('2026-10', '2026-11');
  if found_statements = 0 and found_locks = 0 then
    raise notice '0570: no such statements or locks (an empty database, or gone already): nothing to do';
    return;
  end if;
  if coalesce(cardinality(uids), 0) <> 2 or found_statements <> 6 or found_locks <> 24 then
    raise exception '0570: % of 2 units, % of 6 statements and % of 24 locks are here. Nothing changed.', coalesce(cardinality(uids), 0), found_statements, found_locks;
  end if;

  -- Each unit: its contract ended, its owner's only unit, nothing locked or final after November, and nobody paid.
  for u in select x.id, x.owner_id, ended ->> md5(x.id) as last_day, c.id as contract_id, c.unit_id as contract_unit, c.revenue_model, c.minimum_guarantee, c.ends_on, c.guarantee_ends_on
             from units x left join owner_contracts c on c.id = x.contract_id where x.id = any (uids) loop
    if u.contract_id is null or u.contract_unit is distinct from u.id or u.revenue_model is distinct from 'management_guarantee' or coalesce(u.minimum_guarantee, 0) <= 0
       or left(u.ends_on, 10) is distinct from u.last_day or left(u.guarantee_ends_on, 10) is distinct from u.last_day then
      raise exception '0570: a unit''s contract, or its monthly minimum, has not ended as it had on 29 Dec 2026. Nothing changed.';
    end if;
    if exists (select 1 from units o where o.owner_id = u.owner_id and o.id <> u.id) then
      raise exception '0570: the owner has another unit. Nothing changed.';
    end if;
    if exists (select 1 from owner_report_locks l where l.unit_id = u.id and l.month > '2026-11')
       or exists (select 1 from owner_statements os where os.owner_id = u.owner_id and left(os.period_start::text, 10) >= '2026-10-01' and not os.id = any (sids)) then
      raise exception '0570: the unit has a later lock, or its owner another statement from October 2026 on. Nothing changed.';
    end if;
    if exists (select 1 from scm.payment_vouchers v join scm.payment_voucher_lines vl on vl.pv_id = v.id
                where v.owner_month is not null and v.status <> 'CANCELLED' and vl.unit_id = u.id) then
      raise exception '0570: a voucher pays the owner of the unit: settle that first. Nothing changed.';
    end if;
  end loop;
  select sum(os.net_payout) into owed from owner_statements os where os.id = any (sids) and left(os.period_start::text, 10) = '2026-11-01';
  if exists (select 1 from scm.ap_invoices i
              where i.owner_month = '2026-11' and i.owner_kind = 'PS' and i.status <> 'CANCELLED' and coalesce(i.paid_sen, 0) > i.total_sen - owed) then
    raise exception '0570: November''s invoice is paid beyond what is left of it without these units. Nothing changed.';
  end if;

  -- The locks keep nothing, and nothing was posted from them.
  if exists (select 1 from owner_report_locks l where l.unit_id = any (uids) and l.month in ('2026-10', '2026-11') and l.frozen is distinct from empty -> l.stage) then
    raise exception '0570: a lock keeps something. Nothing changed.';
  end if;
  if exists (select 1 from owner_report_locks l
               join (select a.reference from owner_adjustments a union all select v.reference from company_late_changes v) p
                 on p.reference in ('stage-lock:' || l.id, 'stage-lock-carried:' || l.id)
              where l.unit_id = any (uids)) then
    raise exception '0570: a late change was posted from one of the locks. Nothing changed.';
  end if;

  -- 1. The statements: as each was made, the minimum and nothing else, with nothing hanging on it.
  for w in select x.id as unit_id, x.owner_id, c.minimum_guarantee as minimum, v.*
             from (values
               ('6a96dc8066d97956beaffc1b8931771d', '2026-10-01', sids[1], 'finalised', '2026-12-02T13:41:19.845Z', '2026-12-02T13:41:21.208Z'),
               ('6a96dc8066d97956beaffc1b8931771d', '2026-11-01', sids[2], 'finalised', '2026-12-09T11:07:03.095Z', '2026-12-09T11:07:04.910Z'),
               ('6a96dc8066d97956beaffc1b8931771d', '2026-12-01', sids[3], 'provisional', '2026-12-10T03:44:19.049Z', null),
               ('feab4d63d1814d7ec6e530cde2cd8a24', '2026-10-01', sids[4], 'finalised', '2026-12-02T13:41:22.316Z', '2026-12-02T13:41:23.538Z'),
               ('feab4d63d1814d7ec6e530cde2cd8a24', '2026-11-01', sids[5], 'finalised', '2026-12-09T11:07:06.147Z', '2026-12-09T11:07:07.417Z'),
               ('feab4d63d1814d7ec6e530cde2cd8a24', '2026-12-01', sids[6], 'provisional', '2026-12-10T03:44:19.049Z', null)
             ) v(unit_md5, starts, sid, state, made, made_final)
             join units x on md5(x.id) = v.unit_md5 join owner_contracts c on c.id = x.contract_id loop
    select os.* into s from owner_statements os where os.id = w.sid for update;
    if s.owner_id is distinct from w.owner_id or s.state is distinct from w.state or s.source is distinct from 'generated' or s.sent_at is not null
       or left(s.period_start::text, 10) is distinct from w.starts or s.generated_at::text is distinct from w.made or s.finalised_at::text is distinct from w.made_final
       or s.gross_booking_value <> 0 or s.management_fee <> 0 or s.expenses_total <> 0 or s.adjustments_total is distinct from w.minimum or s.net_payout is distinct from w.minimum then
      raise exception '0570: statement % is not as it was on 29 Dec 2026. Nothing changed.', w.sid;
    end if;
    if (select count(*) from statement_lines l where l.statement_id = w.sid) <> 1
       or not exists (select 1 from statement_lines l where l.statement_id = w.sid and l.unit_id = w.unit_id and l.line_type = 'adjustment' and l.category = 'guarantee_top_up' and l.amount = w.minimum)
       or (select count(*) from statement_units r where r.statement_id = w.sid) <> 1
       or not exists (select 1 from statement_units r where r.statement_id = w.sid and r.unit_id = w.unit_id and r.nights = 0 and r.gross_income = 0 and r.deductions = 0
                        and r.top_up = w.minimum and r.adjustments_total = 0 and r.net_payout = w.minimum) then
      raise exception '0570: statement % has more than the unit''s monthly minimum. Nothing changed.', w.sid;
    end if;
    if exists (select 1 from payouts p where p.statement_id = w.sid) or exists (select 1 from documents d where d.statement_id = w.sid)
       or exists (select 1 from owner_adjustments a where a.statement_id = w.sid or a.reference = 'final-unlock:' || w.sid) then
      raise exception '0570: statement % has a payout, a document or an owner adjustment. Nothing changed.', w.sid;
    end if;
    copy := jsonb_build_object('statement', to_jsonb(s),
      'lines', (select jsonb_agg(to_jsonb(l) order by l.sort_order) from statement_lines l where l.statement_id = w.sid),
      'units', (select jsonb_agg(to_jsonb(r)) from statement_units r where r.statement_id = w.sid));
    -- Its line and its unit row go with it (on delete cascade).
    delete from owner_statements where id = w.sid;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0570', 'statement.delete', 'owner_statements', w.sid, copy::text, jsonb_build_object('deleted', true, 'reason', reason)::text, 'system', stamp);
  end loop;
  if exists (select 1 from owner_statements where id = any (sids)) or exists (select 1 from statement_lines where statement_id = any (sids))
     or exists (select 1 from statement_units where statement_id = any (sids)) then
    raise exception '0570: part of a statement would stay. Nothing changed.';
  end if;

  -- 2. The locks, as Unlock takes each away.
  for k in select l.* from owner_report_locks l where l.unit_id = any (uids) and l.month in ('2026-10', '2026-11') order by l.unit_id, l.month, l.locked_at, l.id loop
    delete from owner_report_locks where id = k.id;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0570', 'owner_report.unlock', 'units', k.unit_id, to_jsonb(k)::text,
       jsonb_build_object('month', k.month, 'stage', k.stage, 'reason', reason, 'withdrawn', 0, 'carried', 0,
         'company', jsonb_build_object('withdrawn', 0, 'carried', 0))::text, 'system', stamp);
  end loop;
  raise notice '0570: 6 statements (4 final, 2 drafts) and 24 locks of 2 units the company no longer runs are gone';
end $$;
