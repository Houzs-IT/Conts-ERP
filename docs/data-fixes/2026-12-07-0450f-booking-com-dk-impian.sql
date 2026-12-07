-- APPLIED to production on 7 Dec 2026 (20:55 Malaysian time) as migration 0450f (migrate-production.yml,
-- --only=0450f, the dry run first), after #1602 was merged. Written as 0452 (#1570), which never ran: every run stops at
-- 0451 ("edited after it ran"). Kept here, not in migrations-pg: a one-off change of production rows;
-- public.pos_migrations keeps its row (no row for 0452). That run then stopped at 0451 again, not part of this fix.
-- It said:
--   0450f: B-04-11 2026-11-01 to 2026-11-02 (6608028484, hp-res-5966711292): brings in RM 136.23; SST RM 6.45 becomes
--     RM 6.05 and the RM 10.00 city tax is added: RM 145.83, updated_at was 2026-12-04T13:25:55.789Z
--   0450f: B-04-11 2026-12-18 to 2026-12-29 (6647660837, hp-res-6833804033): brings in RM 1,825.28; SST RM 158.51
--     becomes RM 158.11 and the RM 10.00 city tax is added: RM 1,834.88, updated_at was 2026-12-04T13:25:55.790Z
--   0450f: DK IMPIAN's SST and city tax on 2 Booking.com stays, RM 19.20 more
-- Checked after (read only): the 1-2 Nov stay is 176.65 with SST 6.05 and city tax 10.00, bringing in 145.83
-- (Booking.com paid 145.82); the 18-29 Dec stay is 2,229.51 with SST 158.11 and city tax 10.00, bringing in 1,834.88;
-- the 5-6 Dec stay, already right, is as it was. When it ran, B-04-11's November had a utilities and a misc lock (taken
-- by YUAN MIN that evening) but no income lock, so the change counts in November as usual. The live Unit report shows
-- the 1-2 Nov stay at RM 145.83 in November and the 18-29 Dec stay at RM 1,834.88 in December.
--
-- 0450f_booking_com_dk_impian (written as 0452, #1570): DK IMPIAN's Booking.com stays from the HostPlatform API get the
-- SST as Booking.com works it out there and DK IMPIAN's RM 10 city tax (chew, 4 Dec 2026: B-04-11's 1-2 Nov stay was
-- paid 145.82, not the 136.23 0450 gave it; shown Booking.com's price details for it, "要，补上").
--
-- Numbered 0450f, not 0452: every migrate run stops at 0451 (edited after it ran), so 0452 never ran on production
-- (public.pos_migrations has no row for it) and the 1-2 Nov stay still brought in 136.23. chew, 7 Dec 2026, showing that
-- stay's Booking.com page again: "dk impian 的Booking.com 的还是不太对". A file sorted before 0451 still applies, as 0450a
-- to 0450e did; the run then ends red at 0451.
--
-- Why: 0450 added Booking.com's SST as 8% of the price less RM 80, the cleaning fee Booking.com does not tax at Trion KL,
-- CONTINEW, ARTE MONT KIARA and RC. DK IMPIAN's Booking.com property has a RM 85 cleaning fee and a RM 10 city tax a
-- stay: B-04-11's 1-2 Nov stay is 75.60 room + 8% SST 6.05 + city tax 10 + cleaning 85 = 176.65, paid out as 145.82.
-- With this change (functions/_lib/hostplatformImport.ts bookingComStay) new API bookings get both; the API never
-- rewrites an existing booking's money, so this corrects the ones already in.
--
-- What it changes, as production is when it runs: a Booking.com stay at DK IMPIAN from the HostPlatform API, checking in
-- from 1 Nov 2026, not cancelled, with no tourism tax recorded. Its SST becomes 8% of the price less RM 85, the RM 10
-- city tax is recorded as its tourism tax (as the CSV import keeps a city or tourism tax), and its booking value is the
-- price with both, so what it brings in (booking value less Booking.com's fee) goes up by RM 9.60. Nothing else changes:
-- the room amount, Booking.com's fee, dates, guest, state and payments.
--
-- On production on the evening of 4 Dec 2026 (read only), 2 stays, RM 19.20:
--   unit      stay              Booking.com ref  brings in now   SST              after
--   B-04-11    1-2 Nov 2026     6608028484           136.23      6.45 -> 6.05       145.83   Booking.com paid 145.82
--   B-04-11   18-29 Dec 2026    6647660837         1,825.28    158.51 -> 158.11   1,834.88
-- The sen against Booking.com's 145.82 is in the API's fee, 30.82: Booking.com's commission with its SST, rounded the
-- other way. It is left as the API gave it. Neither month had B-04-11's Revenue locked or a final statement. A stay
-- whose month is locked or final by the time this runs is still changed, and its notice says so: the late update
-- (ownerLocks.ts syncLate) takes the difference to the next open month, as for any later change to a locked month's stay.
-- Still so on 7 Dec 2026 (read only): the same 2 stays, unchanged since 4 Dec; B-04-11 has no lock from November on and
-- its owner's November statement is a draft. B-04-11's 5-6 Dec stay came in after #1570 with both, so it is not touched.
--
-- It stops, changing nothing, if one of them does not hold the money 0450 or the API import wrote (price = room +
-- cleaning and other fees + Booking.com's fee, with the SST of the RM 80 rule on top), that is, its money was changed
-- after it came in. An empty database, or one with nothing left to correct, is left alone; run again after it is done,
-- it does nothing. The notices list every stay it changes, with its updated_at before.
--
-- REVERSAL (each updated_at back from the apply notices):
--   update pos.reservations set
--     gross_booking_value = gross_booking_value - sst_amount - tourism_tax
--       + greatest(0, round((gross_booking_value - sst_amount - tourism_tax - 8000) * 8 / 100.0))::int,
--     sst_amount = greatest(0, round((gross_booking_value - sst_amount - tourism_tax - 8000) * 8 / 100.0))::int,
--     tourism_tax = null
--   where id in ('hp-res-5966711292', 'hp-res-6833804033') and tourism_tax = 1000;
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450f, dry run first. #1570's
-- code is live since 4 Dec 2026, so no DK IMPIAN Booking.com stay comes in the old way any more.
set local search_path = pos;
set local lock_timeout = '5s';

-- The stays to correct, as production is now: price is the booking value without the SST.
create temp table s0450f on commit drop as
select s.*,
  greatest(0, round((s.price - 8000) * 8 / 100.0))::int as sst80,
  greatest(0, round((s.price - 8500) * 8 / 100.0))::int as sst85
from (
  select r.id, r.unit_id, u.owner_id, coalesce(nullif(u.unit_code, ''), u.unit_number, r.unit_id) as unit_code,
    r.external_ref, left(r.check_in, 10) as check_in, left(r.check_out, 10) as check_out,
    r.gross_booking_value as gross, r.channel_fee as fee, r.room_revenue as room, coalesce(r.sst_amount, 0) as sst,
    coalesce(r.guest_cleaning_fee, 0) + coalesce(r.extra_fees, 0) as other_fees, r.updated_at,
    r.gross_booking_value - coalesce(r.sst_amount, 0) as price
  from reservations r
  join units u on u.id = r.unit_id
  join properties p on p.id = u.property_id
  where upper(trim(p.name)) = 'DK IMPIAN' and r.channel = 'booking_com' and r.tourism_tax is null
    and r.notes like 'Imported from the HostPlatform API%'
    and r.check_in >= '2026-11-01' and r.state in ('confirmed', 'checked_in', 'checked_out')
) s;

do $$
declare
  bad text;
  n int;
  n_done int;
  sen bigint;
  r record;
begin
  select count(*), coalesce(sum(sst85 + 1000 - sst), 0) into n, sen from s0450f;
  if n = 0 then
    raise notice '0450f: no DK IMPIAN Booking.com stay to correct (an empty database, or already done)';
    return;
  end if;

  -- Each holds the money 0450 or the API import wrote: price = room + cleaning and other fees + Booking.com's fee, and
  -- the SST of the RM 80 rule on top.
  select string_agg(unit_code || ' ' || check_in || ' ' || coalesce(external_ref, id), ', ') into bad
  from s0450f where room is null or price <> room + other_fees + fee or sst <> sst80;
  if bad is not null then
    raise exception '0450f: a stay''s money is not as 0450 or the API import wrote it: %', bad;
  end if;

  for r in
    select s.*,
      exists (select 1 from owner_report_locks k where k.unit_id = s.unit_id and k.stage = 'income' and k.month = left(s.check_in, 7))
        or exists (select 1 from owner_statements o where o.owner_id = s.owner_id and left(o.period_start::text, 7) = left(s.check_in, 7)
          and o.state in ('finalised', 'sent', 'paid')) as closed
    from s0450f s order by s.check_in, s.unit_code
  loop
    raise notice '0450f: % % to % (%, %): brings in RM %; SST RM % becomes RM % and the RM 10.00 city tax is added: RM %, updated_at was %',
      r.unit_code, r.check_in, r.check_out, r.external_ref, r.id,
      to_char((r.gross - r.fee) / 100.0, 'FM999,990.00'), to_char(r.sst / 100.0, 'FM999,990.00'), to_char(r.sst85 / 100.0, 'FM999,990.00'),
      to_char((r.price + r.sst85 + 1000 - r.fee) / 100.0, 'FM999,990.00'),
      coalesce(r.updated_at, '-') || case when r.closed then '; its month is locked or final, so the late update carries the difference to the next open month' else '' end;
  end loop;

  update reservations x set gross_booking_value = s.price + s.sst85 + 1000, sst_amount = s.sst85, tourism_tax = 1000,
    updated_at = to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from s0450f s
  where x.id = s.id and x.tourism_tax is null and x.gross_booking_value = s.gross;
  get diagnostics n_done = row_count;
  if n_done <> n then
    raise exception '0450f: expected to change % stays, changed %', n, n_done;
  end if;

  raise notice '0450f: DK IMPIAN''s SST and city tax on % Booking.com stays, RM % more', n, to_char(sen / 100.0, 'FM999,990.00');
end
$$;
