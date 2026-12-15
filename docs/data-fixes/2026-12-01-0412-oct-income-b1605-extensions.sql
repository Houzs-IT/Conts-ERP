-- APPLIED to production on 1 Dec 2026 as migration 0412 (migrate-production.yml, --only=0412). Kept here, not in
-- migrations-pg: a one-off fix of two production reservations; public.pos_migrations keeps its row. After it,
-- HMTN38E4TM was kept at 457.09 on the October Airbnb reconciliation and B-16-05 (A)'s October income was unlocked
-- and locked again. Checked after: HMTN38E4TM 549.00 / 91.91 (net 457.09), HMWNAC5MZF 1,044.80 / 174.90 (net 869.90).

-- 0412_oct_income_b1605_extensions: one-off data fix of October income, chew 1 Dec 2026 ("可以"; the October owner
-- report checked against chew's owner workbook, its 订单数据 sheet, reports/owner-report-oct26-income-diff-by-booking.csv).
-- Two Airbnb stays at CONTINEW B-16-05 were made longer after Airbnb's first payout. Airbnb paid the first nights in
-- October (the October Airbnb file) and the added nights in November (November's file, not uploaded yet). The
-- reservations hold only what October paid (HMWNAC5MZF was set to it on the reconciliation page on 17 Nov); the
-- workbook holds the whole stay, and chew confirmed it ("我应该知道什么原因了，因为有一笔是11月才收到RM89.25"):
--   HMTN38E4TM  B-16-05 (A)  29 Oct-2 Nov, 4 nights  October 367.84 + November 89.25 = 457.09
--                            (workbook: gross 549.00, Airbnb fee 91.91)
--   HMWNAC5MZF  B-16-05 (B)  29 Oct-6 Nov, 8 nights  October 367.84 + 184.09, November 317.97 = 869.90
--                            (workbook: gross 1,044.80, Airbnb fee 174.90)
-- Each takes the workbook's whole stay, split over the months by its nights: October gets 3 of 4 nights (342.82) and
-- 3 of 8 nights (326.21), as the workbook. Once November's Airbnb file is in, the reconciliation adds both months'
-- payouts and finds each equal. B-16-05 (A)'s October income is locked: it is unlocked after this and locked again,
-- so October takes the change (October carries nothing late, settings report.lateFrom).
-- Each row is checked first as it was on 1 Dec 2026 (its unit, dates, gross and fee), and one that changed stops it
-- all. On an empty database nothing changes.
-- REVERSAL: update pos.reservations set gross_booking_value = 43632, channel_fee = 6848 where id = 'hp-res-1UTSQ5FV9';
--           update pos.reservations set gross_booking_value = 62041, channel_fee = 6848 where id = 'hp-res-86ESBDX8B';
set local search_path = pos;
set local lock_timeout = '5s';

create temp table res_0412 (id text, ref text, unit_code text, check_in text, check_out text,
                            from_gross integer, from_fee integer, to_gross integer, to_fee integer) on commit drop;
insert into res_0412 values
  ('hp-res-1UTSQ5FV9', 'HMTN38E4TM', 'B-16-05 (A)', '2026-10-29', '2026-11-02', 43632, 6848, 54900, 9191),
  ('hp-res-86ESBDX8B', 'HMWNAC5MZF', 'B-16-05 (B)', '2026-10-29', '2026-11-06', 62041, 6848, 104480, 17490);

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from res_0412 f join reservations r on r.id = f.id;
  if found_n = 0 then
    raise notice '0412: neither reservation is here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.ref, ', ') into bad
    from res_0412 f left join reservations r on r.id = f.id left join units u on u.id = r.unit_id
   where r.id is null or r.external_ref is distinct from f.ref or r.channel <> 'airbnb'
      or u.unit_code is distinct from f.unit_code or left(r.check_in::text, 10) <> f.check_in or left(r.check_out::text, 10) <> f.check_out
      or r.gross_booking_value <> f.from_gross or r.channel_fee <> f.from_fee
      or r.state not in ('confirmed', 'checked_in', 'checked_out');
  if bad is not null then raise exception '0412: not as checked on 1 Dec 2026: %', bad; end if;

  update reservations r set gross_booking_value = f.to_gross, channel_fee = f.to_fee, updated_at = stamp
    from res_0412 f where r.id = f.id;

  select string_agg(f.ref, ', ') into bad from res_0412 f join reservations r on r.id = f.id
   where r.gross_booking_value <> f.to_gross or r.channel_fee <> f.to_fee or r.gross_booking_value - r.channel_fee not in (45709, 86990);
  if bad is not null then raise exception '0412: not set as meant: %', bad; end if;
end $$;
