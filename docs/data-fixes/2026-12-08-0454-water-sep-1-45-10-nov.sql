-- APPLIED to production on 8 Dec 2026 (21:55 Malaysian time) as migration 0454 (migrate-production.yml,
-- --only=0454, the dry run first), after #1627 was merged. Kept here, not in migrations-pg: a one-off change of
-- production rows; public.pos_migrations keeps its row. The run ended green ("Applied 1."). It said:
-- "0454: 1-45-10 water Sep 2026 RM 10.00 charged to the owner on November 2026 (late bill): November utilities +
-- RM 10.00".
-- Checked after (read only): the bill 3f5a8fcb-c6a5-41c6-91ea-8e070360d6f9 (water, RM 10.00, 30 Sep 2026,
-- HPV-2610-027) is charged to the owner, not record only, deducted in November 2026 as a late bill, described
-- "Water Sep 2026". One history line ("Data fix 0454", expense.update).
-- Live: the Unit report for November 2026, STAR-14510: water RM 19.75 ("Water Sep 2026 (late bill)" RM 10.00 and
-- "Water Nov 2026 (Air Selangor)" RM 9.75), utilities RM 275.95.
-- 0454_water_sep_1_45_10_nov: the September 2026 water bill of Star Residences One 1-45-10 (RM 10.00, paid by the company
-- on HPV-2610-027) was kept record only when October 2026 was closed from the owner workbook, which charged RM 6.50 for
-- October's water and nothing for September's. The owner was never charged for it. chew, 8 Dec 2026: "Starresidence 9月的
-- 水费rm 10 我也要charge owner， 还没charge" and "对，扣在11月".
--
-- This fix changes that one bill (3f5a8fcb-c6a5-41c6-91ea-8e070360d6f9) in place, so it stays one bill and no second
-- one is recorded:
--   - not record only any more: the owner shares it before the split, as every water bill;
--   - deducted in November 2026 (its own month and October are final), marked as a late bill (rolled), so the
--     statement line reads "Water Sep 2026 (late bill)";
--   - the description loses its "record only" note.
-- No payment request: the bill was paid on HPV-2610-027 and stays without a request. Its amount, date, reference and
-- payer (owner) do not change. November 2026 water for 1-45-10 becomes RM 9.75 + RM 10.00 = RM 19.75.
-- A history line ("Data fix 0454", expense.update) on the bill.
--
-- Pre-checks: the bill is as checked on 8 Dec 2026 (1-45-10, water, RM 10.00, 30 Sep 2026, HPV-2610-027, charged to the
-- owner, record only, deducted in October 2026, not paid by the owner, no payment request, no split, no owner's own
-- part); November 2026 is not final for the owner and 1-45-10's November Utilities is not locked (a lock stops it:
-- unlock it first; otherwise the expenses trigger would move the bill to December). Anything else stops it with nothing
-- changed. On an empty database (the bill is not there) nothing changes, and run again it changes nothing.
--
-- REVERSAL:
--   update pos.expenses set record_only = true, deduct_month = '2026-10', rolled = false,
--     description = 'Water Sep 2026 (record only: the owner workbook charges RM 6.50 for October 2026)'
--   where id = '3f5a8fcb-c6a5-41c6-91ea-8e070360d6f9' and deduct_month = '2026-11';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0454, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  e record;
  bad text;
  bill_id constant text := '3f5a8fcb-c6a5-41c6-91ea-8e070360d6f9';
  the_unit constant text := 'hp-unit-692e959b437dec03d5695ec3';
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select x.id, x.unit_id, x.category, x.amount, x.incurred_on::text as incurred_on, x.reference, x.charge_to, x.deduct_month,
         coalesce(x.record_only, false) as record_only, coalesce(x.owner_paid, false) as owner_paid, x.rolled, x.description,
         x.payment_request_id, x.split_of, u.owner_id
    into e
    from expenses x join units u on u.id = x.unit_id
   where x.id = bill_id
     for update of x;
  if not found then
    raise notice '0454: the September 2026 water bill of 1-45-10 is not here (an empty database): nothing to do';
    return;
  end if;
  if not e.record_only and e.deduct_month = '2026-11' then
    raise notice '0454: the September 2026 water bill of 1-45-10 is on November 2026 already: nothing to do';
    return;
  end if;

  -- The bill as checked on 8 Dec 2026.
  if e.unit_id is distinct from the_unit or e.category <> 'water' or e.amount <> 1000 or left(e.incurred_on, 10) <> '2026-09-30'
     or e.reference is distinct from 'HPV-2610-027' or e.charge_to <> 'owner' or not e.record_only or e.deduct_month <> '2026-10'
     or e.owner_paid or e.payment_request_id is not null or e.split_of is not null then
    raise exception '0454: the September 2026 water bill of 1-45-10 is not as checked on 8 Dec 2026: unit %, %, RM %, %, ref %, charged to %, record only %, month %, owner paid %, request %, split of %',
      e.unit_id, e.category, e.amount / 100.0, e.incurred_on, e.reference, e.charge_to, e.record_only, e.deduct_month, e.owner_paid, e.payment_request_id, e.split_of;
  end if;
  if exists (select 1 from owner_adjustments o where o.expense_id = bill_id) or exists (select 1 from expenses p where p.split_of = bill_id) then
    raise exception '0454: the September 2026 water bill of 1-45-10 has an owner''s part or a split since 8 Dec 2026';
  end if;

  -- November 2026 open for the owner, and 1-45-10's November Utilities not locked.
  select string_agg(s.state, ', ') into bad from owner_statements s
   where s.owner_id = e.owner_id and s.period_start = '2026-11-01' and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0454: November 2026 is final for the owner of 1-45-10 (%)', bad; end if;
  if exists (select 1 from owner_report_locks l where l.unit_id = the_unit and l.month = '2026-11' and l.stage = 'utilities') then
    raise exception '0454: 1-45-10''s November 2026 Utilities is locked: unlock it first';
  end if;

  update expenses set record_only = false, deduct_month = '2026-11', rolled = true, description = 'Water Sep 2026'
   where id = bill_id;
  insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
    (null, 'Data fix 0454', 'expense.update', 'expenses', bill_id,
     jsonb_build_object('recordOnly', true, 'deductMonth', '2026-10', 'description', e.description)::text,
     jsonb_build_object('recordOnly', false, 'deductMonth', '2026-11', 'description', 'Water Sep 2026',
       'reason', 'Never charged to the owner (the workbook skipped it): charged on the November 2026 statement as a late bill.')::text, 'system', stamp);
  raise notice '0454: 1-45-10 water Sep 2026 RM 10.00 charged to the owner on November 2026 (late bill): November utilities + RM 10.00';
end $$;
