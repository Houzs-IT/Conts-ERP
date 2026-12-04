-- APPLIED to production on 2 Dec 2026 as migration 0423 (migrate-production.yml, --only=0423). Kept here, not in
-- migrations-pg: a one-off fix adding two production reservations; public.pos_migrations keeps its row. Checked after:
-- A-31-05 has HMXZXTKX9C (net RM 428.69) and HMBF8ZEYCE (net RM 245.12), and the November Airbnb reconciliation finds
-- both (no longer "Not found").

-- 0423_nov_income_a3105_missing: one-off data fix of November 2026 income, chew 2 Dec 2026 ("好，补进系统").
-- Two Airbnb stays of ASTRUM A-31-05 (listing "Japandi Serenity #4 stops to KLCC") are not in Property OS:
--   - HostPlatform never sent them;
--   - Airbnb paid both in full with nothing taken back, so the guests stayed;
--   - the November Airbnb reconciliation calls them "Not found" (R10) and would book them as company income.
-- They are the owner's stays, so they are added as the stays they were, with the amounts of the November Airbnb file:
--   HMXZXTKX9C  7-10 Nov, 3 nights, Kai Tong Teoh: guest total RM 514.88, Airbnb fee RM 86.19, payout RM 428.69
--               (booked on 31 Oct, before the unit reached HostPlatform's sync on 2 Nov)
--   HMBF8ZEYCE  10-12 Nov, 2 nights, Syafiqah Pika: guest total RM 294.40, Airbnb fee RM 49.28, payout RM 245.12
--               (booked on 10 Nov; why HostPlatform left it out is not known)
-- As 0406 added A-31-05's October stay HM349MPYW5: the guest total and fee, so the net is Airbnb's payout.
-- Checked first, and anything different stops it all:
--   - neither code is in Property OS;
--   - the unit is there;
--   - no other stay on the unit overlaps the dates;
--   - November income is not locked for the unit;
--   - the owner's November statement is not final.
-- On an empty database nothing changes.
-- REVERSAL: delete from pos.reservations where id in ('manual-res-HMXZXTKX9C', 'manual-res-HMBF8ZEYCE');
set local search_path = pos;
set local lock_timeout = '5s';

create temp table nov26_missing (id text, code text, check_in text, check_out text, gross_sen integer, fee_sen integer, note text) on commit drop;
insert into nov26_missing values
  ('manual-res-HMXZXTKX9C', 'HMXZXTKX9C', '2026-11-07', '2026-11-10', 51488, 8619,
   'Added from the November Airbnb file (HMXZXTKX9C, payout RM 428.69): HostPlatform did not send it.'),
  ('manual-res-HMBF8ZEYCE', 'HMBF8ZEYCE', '2026-11-10', '2026-11-12', 29440, 4928,
   'Added from the November Airbnb file (HMBF8ZEYCE, payout RM 245.12): HostPlatform did not send it.');

do $$
declare
  unit_id_ text := 'wb-unit-astrum-a3105';
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not exists (select 1 from units u where u.id = unit_id_) then
    raise notice '0423: unit A-31-05 is not here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.code, ', ') into bad from nov26_missing f where exists (select 1 from reservations r where r.external_ref = f.code);
  if bad is not null then raise exception '0423: already in Property OS: %', bad; end if;
  select string_agg(f.code || ' overlaps ' || coalesce(r.external_ref, r.id), ', ') into bad
    from nov26_missing f join reservations r on r.unit_id = unit_id_ and r.state in ('confirmed', 'checked_in', 'checked_out')
     and left(r.check_in::text, 10) < f.check_out and left(r.check_out::text, 10) > f.check_in;
  if bad is not null then raise exception '0423: another stay is on these dates: %', bad; end if;
  if exists (select 1 from owner_report_locks l where l.unit_id = unit_id_ and l.month = '2026-11' and l.stage = 'income') then
    raise exception '0423: November income is locked for A-31-05 (unlock it first)';
  end if;
  if exists (select 1 from owner_statements s join units u on u.owner_id = s.owner_id and u.id = unit_id_
              where left(s.period_start::text, 7) = '2026-11' and s.state in ('finalised', 'sent', 'paid')) then
    raise exception '0423: the owner''s November statement is final';
  end if;

  insert into reservations (id, unit_id, channel, external_ref, state, check_in, check_out, guests_count, gross_booking_value,
                            channel_fee, collected_revenue, currency, notes, created_at, updated_at)
  select f.id, unit_id_, 'airbnb', f.code, 'checked_out', f.check_in, f.check_out, 1, f.gross_sen, f.fee_sen, 0, 'MYR', f.note, stamp, stamp
    from nov26_missing f;

  select string_agg(f.code, ', ') into bad from nov26_missing f
   where not exists (select 1 from reservations r where r.id = f.id and r.external_ref = f.code and r.unit_id = unit_id_
                      and r.gross_booking_value - r.channel_fee = f.gross_sen - f.fee_sen);
  if bad is not null then raise exception '0423: not added as meant: %', bad; end if;
end $$;
