-- 0519_conts_booking_com_stays: the engine's view of Property OS's Booking.com stays, so a Booking.com payout on the
-- bank statement finds the stay it pays and books itself (engine conts/booking-com-payouts.ts; finance, 22 Dec 2026:
-- Booking.com's money goes in as Airbnb's does, Cr 550-0020 BOOKING.COM naming the stay's unit, once it is in the bank).
-- Read-only, as the other conts_* views (0178): select for scm_engine and service_role only. The money columns are the
-- ones Property OS reads a booking's payout from (functions/_lib/bookingMoney.ts): what the site reported, else the
-- price less the commission and any processing fee. No guest's name or contact is in it.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0519, dry run first.
-- REVERSAL: drop view public.conts_booking_com_stays;
create or replace view public.conts_booking_com_stays as
  select r.id, r.unit_id, btrim(r.external_ref) as code, r.check_in, r.check_out, r.state,
         r.gross_booking_value, r.channel_fee, r.payment_processing_fee, r.payout_amount
    from pos.reservations r
   where r.channel = 'booking_com' and nullif(btrim(r.external_ref), '') is not null;

revoke all on public.conts_booking_com_stays from public, anon, authenticated;
grant select on public.conts_booking_com_stays to scm_engine, service_role;
