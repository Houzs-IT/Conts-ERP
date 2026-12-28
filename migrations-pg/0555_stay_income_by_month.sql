-- 0555_stay_income_by_month: what the engine needs to put a stay's money in the months the guest stayed. chew, 21 Dec 2026:
-- "要，自动搬" (yes, move it by itself), and "收入还是要跟着payout，但是哪一个月还是要跟着他租的晚上 cut off": how much is the
-- payout, which month is the nights. A payout's own entry stays as it is, on the day the bank has it; the engine adds one
-- entry a month that moves what belongs to other months (engine/backend/src/conts/stay-months.ts, source STM). chew agreed
-- on the same for Booking.com and for direct bookings. No entry is made by this file.
--
--   472-0000 STAYS PAID IN ANOTHER MONTH    where that part stands between the two months: credit, received for nights still
--                                           to come; debit, nights stayed that are paid later. Each booking's comes to nil.
--                                           An account that exists already is left as it is.
--
--   public.conts_stay_income                each booking's money on the stay accounts (550-0010 Airbnb, 550-0020 Booking.com,
--                                           550-0040 direct), a row for each unit, account, team and month: what is booked,
--                                           and what STM entries have moved in or out. Beside it the stay: whether it counts,
--                                           its days (a guest who moved: those in that unit), its nights and host payout, as
--                                           the Unit report has them (functions/_lib/revenue.ts, unitMoves.ts).
--     Which booking a line is for: the code in its words (Airbnb's HM..., "Booking.com: ...", an STM entry's own). Money
--     received for a direct booking has none, so it is, of its unit's direct stays that count, the one its words name (its
--     reference, or the day it begins); and when they name no day, on 550-0040 alone, the one stay worth that amount, else
--     the next to begin within a month. A line none of these fits is not here, and stays in its month.
--     Only bookings with a night or money in more than one month, or moved already, whose last night or money is in the last
--     three months: older ones keep what they have.
-- Read-only, as the other conts_* views (0178): select for scm_engine and service_role only. No guest is in it.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0555_stay_income_by_month, the
-- dry run first.
-- REVERSAL (revert the code first; an account that has entries stays): drop view public.conts_stay_income;
--   delete from scm.accounts a where a.company_id = 1 and a.account_code = '472-0000'
--     and not exists (select 1 from scm.journal_entry_lines l where l.company_id = 1 and l.account_code = a.account_code);

set local lock_timeout = '5s';

insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code, section) values
  (1, '472-0000', 'STAYS PAID IN ANOTHER MONTH', 'LIABILITY', null, 'CURRENT LIABILITIES')
on conflict (company_id, account_code) do nothing;

create or replace view public.conts_stay_income as
with books as (
  -- From the ledger's first day; no booking's money goes back fifteen months.
  select greatest((select s.ledger_start_date from scm.acc_company_settings s where s.company_id = 1),
                  (date_trunc('month', current_date) - interval '15 months')::date) as start
), stays as (
  select r.channel, case when r.external_ref ~ '^[A-Za-z0-9_-]{3,40}$' then r.external_ref else r.id end as code, r.unit_id,
         r.check_in::date as check_in, r.check_out::date as check_out, r.state in ('confirmed', 'checked_in', 'checked_out') as counted,
         case when r.gross_booking_value - coalesce(r.channel_fee, 0) > 0 then r.gross_booking_value - coalesce(r.channel_fee, 0)
              else coalesce(r.collected_revenue, 0) end as host_sen,
         mv.moved_on::date as moved_on, mv.from_unit_id, mv.to_unit_id
    from books, pos.reservations r
    left join pos.reservation_unit_moves mv on mv.reservation_id = r.id and mv.moved_on::date > r.check_in::date and mv.moved_on::date < r.check_out::date
   where r.channel in ('airbnb', 'booking_com', 'direct') and r.check_out::date > r.check_in::date and r.check_out::date >= books.start - 31
), stay as (
  select distinct on (channel, code) * from stays order by channel, code, counted desc, check_in desc
), part as (
  -- A stay's days in each unit it was in.
  select channel, code, unit_id, check_in as from_day, check_out as to_day from stay where moved_on is null
  union all select channel, code, from_unit_id, check_in, moved_on from stay where moved_on is not null
  union all select channel, code, to_unit_id, moved_on, check_out from stay where moved_on is not null
), line as (
  select v.line_id, v.account_code, v.unit_id, v.sub_department_id, v.entry_date, v.source_type, v.credit_sen - v.debit_sen as sen, coalesce(v.notes, '') as words,
         coalesce(substring(v.notes from '\m(HM[A-Z0-9]{8})\M'), substring(v.notes from '^Booking\.com: ([0-9]{6,12})\M'), substring(v.notes from '^Direct booking: ([A-Za-z0-9_-]+)')) as code,
         case when v.notes ~ '\mHM[A-Z0-9]{8}\M' then 'airbnb' when v.notes ~ '^Booking\.com: ' then 'booking_com' else 'direct' end as channel
    from books, scm.v_gl_entries v
   where v.company_id = 1 and v.posted and not v.reversed and v.reversed_by_je is null
     and v.account_code in ('550-0010', '550-0020', '550-0040') and v.entry_date >= books.start
), direct as (
  -- A refund (below zero), and a receipt keyed on another platform's account, have to name their stay.
  select l.line_id, coalesce(
           (array_agg(s.code order by s.check_in) filter (where s.named))[1],
           case when l.account_code = '550-0040' and l.sen > 0 and l.words !~* '(^|[^0-9/.-])(0?[1-9]|[12][0-9]|3[01])\s*([/.]\s*(0?[1-9]|1[0-2])([^0-9]|$)|(st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))'
                then coalesce(case when count(*) filter (where s.host_sen = l.sen) = 1 then max(s.code) filter (where s.host_sen = l.sen) end,
                              (array_agg(s.code order by s.check_in) filter (where s.check_out > l.entry_date and s.check_in < l.entry_date + 31))[1]) end) as code
    from line l
    cross join lateral (
      select t.code, t.check_in, t.check_out, t.host_sen,
             position(upper(t.code) in upper(l.words)) > 0
             or l.words ~* format('(^|[^0-9/.-])0?%s\s*([/.]\s*0?%s([^0-9]|$)|(st|nd|rd|th)?\s*%s)', extract(day from t.check_in), extract(month from t.check_in), to_char(t.check_in, 'mon')) as named
        from stay t
       where t.channel = 'direct' and t.counted and t.unit_id = l.unit_id and t.check_out > l.entry_date - 31 and t.check_in < l.entry_date + 366
    ) s
   where l.code is null and (l.account_code = '550-0040' or l.source_type = 'RCT')
   group by l.line_id, l.account_code, l.words, l.entry_date, l.sen
), money as (
  select l.channel, coalesce(l.code, d.code) as code, l.unit_id, l.account_code, l.sub_department_id, to_char(l.entry_date, 'YYYY-MM') as month,
         coalesce(sum(l.sen) filter (where l.source_type is distinct from 'STM'), 0) as booked_sen,
         coalesce(sum(l.sen) filter (where l.source_type = 'STM'), 0) as moved_sen,
         max(l.entry_date) as last_day, bool_or(l.source_type is not distinct from 'STM') as has_moved
    from line l left join direct d on d.line_id = l.line_id
   where coalesce(l.code, d.code) is not null
   group by l.channel, coalesce(l.code, d.code), l.unit_id, l.account_code, l.sub_department_id, to_char(l.entry_date, 'YYYY-MM')
), booking as (
  select m.*, coalesce(w.counted, false) as counted, w.check_in, w.check_out, w.host_sen, p.from_day, p.to_day,
         min(m.month) over b as first_month, max(m.month) over b as last_month, max(m.last_day) over b as last_money, bool_or(m.has_moved) over b as any_moved
    from money m
    left join stay w on w.channel = m.channel and w.code = m.code
    left join part p on p.channel = m.channel and p.code = m.code and p.unit_id = m.unit_id
  window b as (partition by m.channel, m.code)
)
select channel, code, unit_id, account_code, sub_department_id, month, booked_sen::bigint as booked_sen, moved_sen::bigint as moved_sen, counted,
       to_char(check_in, 'YYYY-MM-DD') as check_in, to_char(check_out, 'YYYY-MM-DD') as check_out,
       to_char(coalesce(from_day, check_in), 'YYYY-MM-DD') as from_day, to_char(coalesce(to_day, check_out), 'YYYY-MM-DD') as to_day, coalesce(host_sen, 0) as host_sen
  from booking
 where (any_moved or (counted and (first_month <> last_month or to_char(check_in, 'YYYY-MM') <> first_month or to_char(check_out - 1, 'YYYY-MM') <> first_month)))
   and greatest(last_money, check_out) >= date_trunc('month', current_date) - interval '3 months';

revoke all on public.conts_stay_income from public, anon, authenticated;
grant select on public.conts_stay_income to scm_engine, service_role;
