-- APPLIED to production on 1 Dec 2026 as migration 0417 (migrate-production.yml, --only=0417). Kept here, not in
-- migrations-pg: a one-off fix of four production bills; public.pos_migrations keeps its row. The three units' October
-- utilities were unlocked before it and locked again after. Checked after: the four bills are record only and the three
-- units' October utilities on the Unit report are 0, as the owner workbook.

-- 0417_oct_utilities_blocked_units_record_only: one-off data fix of October utilities, chew 1 Dec 2026 ("可以，改成不收").
-- Three units the company no longer runs (Blocked on their unit page: "他们blocked了就是没做了") had October utility bills
-- charged to their owners, though the owner workbook paid October without charging them (they are not on its 整体报告):
--   MK2-30-05  ARTE MONT KIARA  electricity 224.45 (0408, from the workbook's bills sheet), water 49.80 (27 Oct)
--   S-23A-29   ASTRUM AMPANG    electricity 86.35 (27 Oct)
--   B-36-02    Trion KL         water 26.81 (the workbook import, an August bill deducted in October)
-- Each bill is kept for the record only, not charged to the owner (RM 387.41 in all), as the workbook. None is on a
-- payment request or has an owner adjustment. Their October utilities are unlocked before this and locked again after,
-- so October takes the change (October carries nothing late, settings report.lateFrom).
-- Every row is checked first as it was on 1 Dec 2026 (its unit, kind, amount, months, charged to the owner, no request or
-- O2; no October utilities lock on its unit), and one that changed stops it all. On an empty database nothing changes.
-- REVERSAL: update pos.expenses set record_only = false where id in (the ids below);
set local search_path = pos;
set local lock_timeout = '5s';

create temp table exp_0417 (id text, unit_code text, category text, amount_sen integer, bill_month text) on commit drop;
insert into exp_0417 values
  ('oct26-wb-mk2-30-05-electricity', 'MK2-30-05', 'electricity', 22445, '2026-10'),
  ('89f30466-e434-4ba6-bde8-6aa26d904ca8', 'MK2-30-05', 'water', 4980, '2026-09'),
  ('d401b5db-7c0d-4885-bbac-97c26d2806b1', 'S-23A-29', 'electricity', 8635, '2026-10'),
  ('wb-exp-trion-b3602-water-202609', 'B-36-02', 'water', 2681, '2026-08');

do $$
declare
  found_n integer;
  bad text;
begin
  select count(*) into found_n from exp_0417 f join expenses e on e.id = f.id;
  if found_n = 0 then
    raise notice '0417: none of these bills is here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.id, ', ') into bad
    from exp_0417 f left join expenses e on e.id = f.id left join units u on u.id = e.unit_id
   where e.id is null or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code or e.category <> f.category
      or e.amount <> f.amount_sen or left(e.incurred_on::text, 7) <> f.bill_month or e.deduct_month <> '2026-10'
      or coalesce(e.record_only, false) or e.charge_to <> 'owner' or e.payment_request_id is not null
      or exists (select 1 from owner_adjustments o where o.expense_id = e.id);
  if bad is not null then raise exception '0417: not as checked on 1 Dec 2026: %', bad; end if;
  select string_agg(distinct f.unit_code, ', ') into bad
    from exp_0417 f join expenses e on e.id = f.id
    join owner_report_locks l on l.unit_id = e.unit_id and l.month = '2026-10' and l.stage = 'utilities';
  if bad is not null then raise exception '0417: October utilities are locked for % (unlock them first)', bad; end if;

  update expenses e set record_only = true from exp_0417 f where e.id = f.id;

  select string_agg(f.id, ', ') into bad from exp_0417 f join expenses e on e.id = f.id where not coalesce(e.record_only, false);
  if bad is not null then raise exception '0417: not record only as meant: %', bad; end if;
end $$;
