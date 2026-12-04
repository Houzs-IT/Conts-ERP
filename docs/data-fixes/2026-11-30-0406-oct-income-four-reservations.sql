-- APPLIED to production on 30 Nov 2026 as migration 0406 (migrate-production.yml, --only=0406). Kept here, not in
-- migrations-pg: a one-off fix of four production reservations; public.pos_migrations keeps its row. Checked after:
-- October income A-47-12 RM 4,634.81 (both rooms), S-22-04 RM 2,033.52, C-11-08 RM 4,464.68, A-31-05 RM 230.47, as the
-- owner workbook.

-- 0406_oct_income_four_reservations: one-off data fix of October income, chew 30 Nov 2026 (the October owner report
-- checked against chew's owner workbook, reports/owner-report-oct26-income-check-2026-11-30.xlsx). None of these units
-- has October locked, so October takes the change itself. On an empty database nothing changes.
--   KYE4HLC6C   SKYLINE A-47-12  24-26 Oct  direct (Mr Kris): HostPlatform sent RM 448 room + RM 100 cleaning = RM 548;
--               the workbook has RM 400 ("我的excel 是多少就多少").
--   HMBNW8XBME  ASTRUM S-22-04   30 Sep-31 Oct  Airbnb paid RM 1,967.84 less an adjustment of RM 9.18 = RM 1,958.66
--               (the October Airbnb file); the reservation held RM 2,044.35 net. The fee stays, the guest total moves.
--   HMPHPDBNXC  TRION C-11-08    10 Sep-8 Oct  Airbnb paid RM 4,289.53 (the workbook; paid in September); held RM 4,225.65.
--   HM349MPYW5  ASTRUM A-31-05   31 Oct-1 Nov  Airbnb, guest total RM 276.80, fee RM 46.33, payout RM 230.47 (the
--               workbook). Not in Property OS: the unit reached HostPlatform's sync on 2 Nov. Added; a HostPlatform copy
--               of it overlaps this one and is left out by the import.
-- REVERSAL: update pos.reservations set gross_booking_value = 54800 where external_ref = 'KYE4HLC6C';
--           update pos.reservations set gross_booking_value = 242493 where external_ref = 'HMBNW8XBME';
--           update pos.reservations set gross_booking_value = 508808 where external_ref = 'HMPHPDBNXC';
--           delete from pos.reservations where id = 'manual-res-HM349MPYW5';
set local search_path = pos;
set local lock_timeout = '5s';

update reservations r
   set gross_booking_value = x.to_sen, updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from (values ('hp-res-KYE4HLC6C', 'KYE4HLC6C', 54800, 40000),
               ('hp-res-KLKZL9G3L', 'HMBNW8XBME', 242493, 233924),
               ('hp-res-4AN862HR7', 'HMPHPDBNXC', 508808, 515196)) as x(id, ref, from_sen, to_sen)
 where r.id = x.id and r.external_ref = x.ref and r.gross_booking_value = x.from_sen;

insert into reservations (id, unit_id, channel, external_ref, state, check_in, check_out, guests_count, gross_booking_value,
                          channel_fee, collected_revenue, currency, notes, created_at, updated_at)
select 'manual-res-HM349MPYW5', u.id, 'airbnb', 'HM349MPYW5', 'checked_out', '2026-10-31', '2026-11-01', 1, 27680, 4633, 0, 'MYR',
       'Added from the October owner workbook (HM349MPYW5, payout RM 230.47): the unit was not in the HostPlatform sync yet.',
       to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from units u
 where u.id = 'wb-unit-astrum-a3105'
   and not exists (select 1 from reservations x where x.external_ref = 'HM349MPYW5');
