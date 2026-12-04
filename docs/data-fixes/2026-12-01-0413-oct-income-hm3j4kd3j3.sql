-- APPLIED to production on 1 Dec 2026 as migration 0413 (migrate-production.yml, --only=0413). Kept here, not in
-- migrations-pg: a one-off fix of one production reservation; public.pos_migrations keeps its row. Checked after:
-- HM3J4KD3J3 1,756.60 / 294.05 (net 1,462.55); B-16-05 (B)'s October income 2,423.05 (the workbook 2,423.04), then
-- locked.

-- 0413_oct_income_hm3j4kd3j3: one-off data fix of October income, chew 1 Dec 2026 ("那就做"; the October owner report
-- checked against chew's owner workbook, its 订单数据 sheet, reports/owner-report-oct26-income-diff-by-booking.csv).
--   HM3J4KD3J3  CONTINEW B-16-05 (B)  23 Sep-6 Oct 2026, 13 nights (8 in September, 5 in October), Airbnb.
-- The reservation holds HostPlatform's booking price: gross 1,884.83, fee 272.27, net 1,612.56. It was never checked
-- against Airbnb's payout: September's Airbnb file is not in Property OS. The workbook holds what Airbnb paid, from
-- Airbnb's own payout file: gross 1,756.60, Airbnb fee 294.05 (Airbnb's 16.74%, as on its other stays), net 1,462.55.
-- The reservation takes the workbook's figures. Split by nights, October gets 562.52 (it held 620.22) and B-16-05 (B)'s
-- October income comes to the workbook's 2,423.04 (2,423.05, a sen of rounding); September gets 900.03, as the
-- workbook. September was paid from the workbook and October carries nothing late (settings report.lateFrom), so no
-- later month pays or charges the difference. B-16-05 (B)'s October income is not locked yet; it is locked after this.
-- The row is checked first as it was on 1 Dec 2026 (its unit, dates, state, gross and fee); if it changed, nothing
-- changes. On an empty database nothing changes.
-- REVERSAL: update pos.reservations set gross_booking_value = 188483, channel_fee = 27227 where id = 'hp-res-29ARRTMGV';
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from reservations where id = 'hp-res-29ARRTMGV';
  if found_n = 0 then
    raise notice '0413: the reservation is not here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(r.external_ref, ', ') into bad
    from reservations r left join units u on u.id = r.unit_id
   where r.id = 'hp-res-29ARRTMGV'
     and (r.external_ref is distinct from 'HM3J4KD3J3' or r.channel <> 'airbnb' or u.unit_code is distinct from 'B-16-05 (B)'
       or left(r.check_in::text, 10) <> '2026-09-23' or left(r.check_out::text, 10) <> '2026-10-06' or r.state <> 'checked_out'
       or r.gross_booking_value <> 188483 or r.channel_fee <> 27227);
  if bad is not null then raise exception '0413: not as checked on 1 Dec 2026: %', bad; end if;

  update reservations set gross_booking_value = 175660, channel_fee = 29405, updated_at = stamp where id = 'hp-res-29ARRTMGV';

  select string_agg(external_ref, ', ') into bad from reservations
   where id = 'hp-res-29ARRTMGV' and (gross_booking_value <> 175660 or channel_fee <> 29405 or gross_booking_value - channel_fee <> 146255);
  if bad is not null then raise exception '0413: not set as meant: %', bad; end if;
end $$;
