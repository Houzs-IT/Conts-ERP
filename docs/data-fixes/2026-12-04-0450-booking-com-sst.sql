-- APPLIED to production on 4 Dec 2026 (21:25 Malaysian time) as migration 0450 (migrate-production.yml, --only=0450,
-- the dry run first), after #1568's code was deployed. Kept here, not in migrations-pg: a one-off change of production
-- rows; public.pos_migrations keeps its row. That run then stopped at 0451 ("edited after it ran"), not part of this fix.
-- It added the SST to exactly the 10 stays the table below lists, RM 385.78; none was in a locked or final month.
-- Checked after: each stay's booking value is up by its SST and the SST is recorded; November 2026's Unit report shows
-- B-33-02's 3-4 Nov stay at 184.38 and B-16-05 (B)'s at 445.63 (12-15 Nov) and 164.91 (29-30 Nov), as Booking.com paid,
-- and B-04-11's 1-2 Nov at 136.23.
-- updated_at before, for the REVERSAL: hp-res-5966711292 and hp-res-6992475863 2026-11-03T08:00:09.795Z;
--   hp-res-5193937199 2026-11-15T03:01:21.412Z; hp-res-6472943389 2026-11-29T16:02:03.808Z; hp-res-6348227239,
--   hp-res-6378578908 and hp-res-6818293482 2026-12-03T18:01:48.110Z; hp-res-5669487408 2026-11-12T13:14:33.549Z;
--   hp-res-6833804033 2026-11-24T09:05:36.815Z; hp-res-6168578565 2026-11-21T06:11:21.543Z.
--
-- 0450_booking_com_sst: Booking.com's SST on the Booking.com stays the HostPlatform API brought in, from November 2026
-- (chew, 4 Dec 2026: "我发现Booking.com capture的amount 不太对"; asked whether to add the SST: "要，补上").
--
-- Why: since 25 Oct 2026 Booking.com stays come in through the HostPlatform API, which leaves out the 8% SST that
-- Booking.com charges the guest and pays out to us with the stay (the CSV export carried it). So the Unit report shows
-- less than Booking.com transferred, by the SST. With this change (functions/_lib/hostplatformImport.ts bookingComSst)
-- new API bookings get it; the API never rewrites an existing booking's money, so this adds it to the ones already in.
-- The SST is 8% of the booking value as imported (the accommodation with Booking.com's fee) less a part Booking.com does
-- not tax, RM 80 a stay, RM 100 at Uno. That rule gives, to the sen, the SST of every Booking.com stay in the CSV
-- exports of September and October 2026, and Booking.com's payouts chew showed: B-16-05 (B) 445.63 (12-15 Nov) and
-- 164.91 (29-30 Nov), B-33-02 184.38 (3-4 Nov).
--
-- What it changes, as production is when it runs: a Booking.com stay from the HostPlatform API, checking in from
-- 1 Nov 2026, not cancelled, with no SST recorded. Its booking value goes up by the SST and the SST is recorded, the way
-- the CSV import stores a Booking.com stay, so what the stay brings in (booking value less Booking.com's fee) goes up by
-- the SST. Nothing else changes: the room amount, Booking.com's fee, dates, guest, state and payments.
-- October 2026 is left alone: its one such stay (Uno 15-3A, 25-26 Oct, RM 16.06 short) is on a final statement.
--
-- On production on the evening of 4 Dec 2026 (read only), 10 stays, RM 385.78:
--   unit          stay              Booking.com ref  brings in now     SST     after
--   B-04-11        1-2 Nov 2026     6608028484           129.78       6.45    136.23   DK IMPIAN: the RM 80 is not confirmed
--   B-33-02        3-4 Nov 2026     6604937815           173.56      10.82    184.38   as Booking.com paid
--   B-16-05 (B)   12-15 Nov 2026    6626508209           411.35      34.28    445.63   as Booking.com paid
--   B-16-05 (B)   29-30 Nov 2026    6656634468           155.90       9.01    164.91   as Booking.com paid
--   MK2-09-15      5-7 Dec 2026     6664319244           356.98      28.90    385.88
--   A-29-02       10-12 Dec 2026    6627083957           494.53      42.51    537.04
--   MK2-09-15     13-14 Dec 2026    6664267132           183.41      11.73    195.14
--   B-04-11       18-29 Dec 2026    6647660837         1,666.77     158.51  1,825.28   DK IMPIAN: the RM 80 is not confirmed
--   MK2-09-15     26-27 Dec 2026    6664060029           238.43      17.17    255.60
--   A2-21-03A      9-11 Jan 2027    6641926735           736.05      66.40    802.45   LAVILE: the RM 80 is not confirmed
--   November RM 60.56, December RM 258.82, January RM 66.40. None of their months had the unit's Revenue locked or a
--   final statement (November's are provisional). A stay whose month is locked or final by the time this runs is still
--   changed, and its notice says so: the late update (ownerLocks.ts syncLate, run by the cron and when statements are
--   generated) takes the difference to the next open month, as for any later change to a locked month's stay.
--
-- It stops, changing nothing, if one of them does not hold the money the API import writes (booking value = room +
-- cleaning and other fees + Booking.com's fee), that is, its money was changed after it came in. An empty database, or
-- one with nothing left to add, is left alone; run again after it is done, it does nothing. The notices list every stay
-- it changes, with its updated_at before.
--
-- REVERSAL (each updated_at back from the apply notices):
--   update pos.reservations set gross_booking_value = gross_booking_value - sst_amount, sst_amount = null
--   where sst_amount is not null and id in ('hp-res-5966711292', 'hp-res-6992475863', 'hp-res-5193937199',
--     'hp-res-6472943389', 'hp-res-6348227239', 'hp-res-5669487408', 'hp-res-6378578908', 'hp-res-6833804033',
--     'hp-res-6818293482', 'hp-res-6168578565');
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450, dry run first, after
-- this change is deployed (so no Booking.com stay comes in without its SST afterwards).
set local search_path = pos;
set local lock_timeout = '5s';

-- The stays to change, as production is now.
create temp table s0450 on commit drop as
select * from (
  select r.id, r.unit_id, u.owner_id, coalesce(nullif(u.unit_code, ''), u.unit_number, r.unit_id) as unit_code,
    r.external_ref, left(r.check_in, 10) as check_in, left(r.check_out, 10) as check_out,
    r.gross_booking_value as gross, r.channel_fee as fee, r.room_revenue as room,
    coalesce(r.guest_cleaning_fee, 0) + coalesce(r.extra_fees, 0) as other_fees, r.updated_at,
    greatest(0, round((r.gross_booking_value - case when upper(trim(p.name)) = 'UNO' then 10000 else 8000 end) * 8 / 100.0))::int as sst
  from reservations r
  join units u on u.id = r.unit_id
  join properties p on p.id = u.property_id
  where r.channel = 'booking_com' and r.sst_amount is null
    and r.notes like 'Imported from the HostPlatform API%'
    and r.check_in >= '2026-11-01' and r.state in ('confirmed', 'checked_in', 'checked_out')
) s
where s.sst > 0;

do $$
declare
  bad text;
  n int;
  n_done int;
  sen bigint;
  r record;
begin
  select count(*), coalesce(sum(sst), 0) into n, sen from s0450;
  if n = 0 then
    raise notice '0450: no Booking.com stay to add SST to (an empty database, or already done)';
    return;
  end if;

  -- Each holds the money the API import writes: booking value = room + cleaning and other fees + Booking.com's fee.
  select string_agg(unit_code || ' ' || check_in || ' ' || coalesce(external_ref, id), ', ') into bad
  from s0450 where room is null or gross <> room + other_fees + fee;
  if bad is not null then
    raise exception '0450: a stay''s money is not as the API import wrote it: %', bad;
  end if;

  for r in
    select s.*,
      exists (select 1 from owner_report_locks k where k.unit_id = s.unit_id and k.stage = 'income' and k.month = left(s.check_in, 7))
        or exists (select 1 from owner_statements o where o.owner_id = s.owner_id and left(o.period_start::text, 7) = left(s.check_in, 7)
          and o.state in ('finalised', 'sent', 'paid')) as closed
    from s0450 s order by s.check_in, s.unit_code
  loop
    raise notice '0450: % % to % (%, %): brings in RM % + SST RM % = RM %, updated_at was %', r.unit_code, r.check_in, r.check_out,
      r.external_ref, r.id, to_char((r.gross - r.fee) / 100.0, 'FM999,990.00'), to_char(r.sst / 100.0, 'FM999,990.00'),
      to_char((r.gross - r.fee + r.sst) / 100.0, 'FM999,990.00'),
      coalesce(r.updated_at, '-') || case when r.closed then '; its month is locked or final, so the late update carries the SST to the next open month' else '' end;
  end loop;

  update reservations x set gross_booking_value = x.gross_booking_value + s.sst, sst_amount = s.sst,
    updated_at = to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from s0450 s
  where x.id = s.id and x.sst_amount is null and x.gross_booking_value = s.gross;
  get diagnostics n_done = row_count;
  if n_done <> n then
    raise exception '0450: expected to change % stays, changed %', n, n_done;
  end if;

  raise notice '0450: SST added to % Booking.com stays, RM %', n, to_char(sen / 100.0, 'FM999,990.00');
end
$$;
