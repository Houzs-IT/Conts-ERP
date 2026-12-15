-- APPLIED to production on 8 Dec 2026 (16:30 Malaysian time) as migration 0450i (migrate-production.yml,
-- --only=0450i, the dry run first), after #1619 was merged. Kept here, not in migrations-pg: a one-off change of
-- production rows; public.pos_migrations keeps its row. The run ended green ("Applied 1."). It said:
-- "0450i: KX12FNK86 (A-39-01, 15-16 Nov 2026) is an owner stay: November income - RM 100.00" and
-- "0450i: the clean of 16 Nov 2026 is paid by The Conts: November cleaning - RM 100.00".
-- Checked after (read only): hp-res-KX12FNK86 is owner_stay; the charge f825b80c-1ac9-4f8d-911b-3a7de5b7d44c (Basic
-- clean, RM 100.00, November 2026) is paid by the_conts; the job a8463302-43ca-4264-977a-23ca41fffb37 is kept, done.
-- Two history lines ("Data fix 0450i"): reservation.channel and expense.update. Live: the Unit report for November 2026
-- lists no Mr Gaberial income for SKYLINE-A3901 (income RM 4,789.13, 23 nights) and 7 Basic cleans (RM 700.00, no
-- 16 Nov line); the owner's share is unchanged at RM 2,174.97 (70% of income less cleaning, utilities and Add. ded.).
-- The reservation's history reads "Marked as owner stay", with the reason.
-- 0450i_owner_stay_kx12fnk86: the owner's own free stay at SKYLINE A-39-01, 15-16 Nov 2026, came in from HostPlatform as a
-- direct reservation (KX12FNK86, "Mr Gaberial", RM 0.00 a night plus a cleaning fee of RM 100.00). chew, 8 Dec 2026:
-- "owner是FOC的，给的100就是cleaning fee"; "owner report是不算的"; "对，照这样改". The RM 100.00 is the cleaning fee the owner
-- paid, so the owner report counts neither side of it. Until now November 2026 counted both:
--   income    "Mr Gaberial", 15-16 Nov, 1 night, Direct     + RM 100.00
--   cleaning  Basic clean, 16 Nov (the clean after the stay)  - RM 100.00
-- This fix:
--   - makes the reservation an owner stay (channel owner_stay), which no income, statement or count takes, as 0404 did
--     for four October owner stays: November loses the RM 100.00 of income and the night.
--   - keeps the clean after it (job a8463302-43ca-4264-977a-23ca41fffb37, finished, its cleaner's pay unchanged), but its
--     charge (f825b80c-1ac9-4f8d-911b-3a7de5b7d44c, "Basic clean" RM 100.00) is paid by The Conts, not the owner: the
--     owner paid that fee directly. "Paid by The Conts" never reaches the owner statement (ownerStatement.ts), and the
--     charge stays on the job, so the unit's Costs card does not offer to charge the clean again.
-- The two cancel: the owner's November 2026 payout does not change. A history line on the reservation and the charge.
-- The HostPlatform sync keeps a reservation's channel (importReservations, source 'api'), so it stays an owner stay.
--
-- Numbered 0450i, not 0453: every migrate run stops at 0451 (edited after it ran), and a file sorted before it still
-- applies, as 0450a to 0450h did; the run then ends red at 0451.
--
-- Pre-checks: the reservation is A-39-01's of 15-16 Nov 2026 with RM 0.00 of room price, a RM 100.00 cleaning fee and no
-- payment; the job is its finished clean with that one charge, RM 100.00, deducted in November 2026; November is not
-- final for the owner, and neither its income nor its Cleaning is locked for the unit (a locked one stops it: unlock it
-- first). Anything else stops it with nothing changed. On an empty database (the reservation is not there) nothing
-- changes, and run again it changes nothing.
--
-- REVERSAL:
--   update pos.reservations set channel = 'direct' where id = 'hp-res-KX12FNK86' and channel = 'owner_stay';
--   update pos.expenses set charge_to = 'owner' where id = 'f825b80c-1ac9-4f8d-911b-3a7de5b7d44c' and charge_to = 'the_conts';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450i, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  r record;
  t record;
  c record;
  bad text;
  res_id constant text := 'hp-res-KX12FNK86';
  job_id constant text := 'a8463302-43ca-4264-977a-23ca41fffb37';
  charge_id constant text := 'f825b80c-1ac9-4f8d-911b-3a7de5b7d44c';
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select x.id, x.channel, x.state, x.external_ref, x.check_in::text as check_in, x.check_out::text as check_out,
         x.gross_booking_value, x.room_revenue, x.guest_cleaning_fee, x.unit_id, u.owner_id,
         coalesce(nullif(u.unit_code, ''), u.unit_number) as code
    into r
    from reservations x join units u on u.id = x.unit_id
   where x.id = res_id
     for update of x;
  if not found then
    raise notice '0450i: reservation KX12FNK86 is not here (an empty database): nothing to do';
    return;
  end if;
  if r.channel = 'owner_stay' and exists (select 1 from expenses e where e.id = charge_id and e.charge_to = 'the_conts') then
    raise notice '0450i: KX12FNK86 is an owner stay and its clean is paid by The Conts already: nothing to do';
    return;
  end if;

  -- The reservation as checked on 8 Dec 2026.
  if r.channel not in ('direct', 'owner_stay') or r.state in ('cancelled', 'no_show', 'inquiry') or r.external_ref is distinct from 'KX12FNK86'
     or r.code is distinct from 'A-39-01' or r.check_in <> '2026-11-15' or r.check_out <> '2026-11-16'
     or r.gross_booking_value is distinct from 10000 or coalesce(r.room_revenue, 0) <> 0 or r.guest_cleaning_fee is distinct from 10000 then
    raise exception '0450i: KX12FNK86 is not as checked on 8 Dec 2026: channel %, state %, unit %, % to %, value %, room %, cleaning fee %',
      r.channel, r.state, r.code, r.check_in, r.check_out, r.gross_booking_value, r.room_revenue, r.guest_cleaning_fee;
  end if;
  if exists (select 1 from booking_payments p where p.reservation_id = res_id) then
    raise exception '0450i: KX12FNK86 has a payment recorded since 8 Dec 2026';
  end if;

  -- The clean after it: finished, on the reservation, with that one charge, RM 100.00, deducted in November 2026.
  select x.id, x.state, x.kind, x.reservation_id, x.unit_id into t from tasks x where x.id = job_id for update;
  if not found or t.state <> 'resolved' or t.kind not in ('turnover', 'deep_clean', 'light_clean') or t.reservation_id is distinct from res_id
     or t.unit_id is distinct from r.unit_id then
    raise exception '0450i: the clean of 16 Nov 2026 is not as checked on 8 Dec 2026';
  end if;
  select string_agg(e.id, ', ') into bad from expenses e where (e.task_id = job_id or e.invoice_task_id = job_id) and e.id <> charge_id;
  if bad is not null then raise exception '0450i: the clean of 16 Nov 2026 has another charge: %', bad; end if;
  select e.* into c from expenses e where e.id = charge_id and e.task_id = job_id for update;
  if not found or c.category <> 'cleaning' or c.amount <> 10000 or c.deduct_month <> '2026-11' or c.unit_id is distinct from r.unit_id
     or c.charge_to not in ('owner', 'the_conts') or c.payment_request_id is not null then
    raise exception '0450i: the charge of the clean of 16 Nov 2026 is not as checked on 8 Dec 2026';
  end if;

  -- November 2026 open for the owner and the unit.
  select string_agg(s.state, ', ') into bad from owner_statements s
   where s.owner_id = r.owner_id and s.state in ('finalised', 'sent', 'paid') and '2026-11-01' >= s.period_start and '2026-11-01' <= s.period_end;
  if bad is not null then raise exception '0450i: November 2026 is final for the owner of A-39-01 (%)', bad; end if;
  select string_agg(l.stage, ', ' order by l.stage) into bad from owner_report_locks l
   where l.unit_id = r.unit_id and l.month = '2026-11' and l.stage in ('income', 'cleaning');
  if bad is not null then raise exception '0450i: November 2026 is locked for A-39-01 (%): unlock it first', bad; end if;

  if r.channel = 'direct' then
    update reservations set channel = 'owner_stay', updated_at = stamp where id = res_id;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0450i', 'reservation.channel', 'reservations', res_id,
       jsonb_build_object('channel', 'direct')::text,
       jsonb_build_object('channel', 'owner_stay', 'reason', 'The owner''s free stay: the RM 100.00 is the cleaning fee the owner paid.')::text, 'system', stamp);
    raise notice '0450i: KX12FNK86 (A-39-01, 15-16 Nov 2026) is an owner stay: November income - RM 100.00';
  end if;
  if c.charge_to = 'owner' then
    update expenses set charge_to = 'the_conts' where id = charge_id;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0450i', 'expense.update', 'expenses', charge_id,
       jsonb_build_object('chargeTo', 'owner')::text,
       jsonb_build_object('chargeTo', 'the_conts', 'taskId', job_id, 'reason', 'The owner paid this cleaning fee directly (owner stay KX12FNK86).')::text, 'system', stamp);
    raise notice '0450i: the clean of 16 Nov 2026 is paid by The Conts: November cleaning - RM 100.00';
  end if;
end $$;
