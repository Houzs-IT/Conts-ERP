-- APPLIED to production on 1 Dec 2026 as migration 0418 (migrate-production.yml, --only=0418). Kept here, not in
-- migrations-pg: a one-off fix of fourteen production bills; public.pos_migrations keeps its row. The five units' October
-- utilities were unlocked before it and locked again after. Checked after: the bills are record only; the five units have
-- nothing left for October, so the Unit report no longer lists them (October income and utilities 122/122 locked).

-- 0418_oct_utilities_managed_units_record_only: one-off data fix of October utilities, chew 1 Dec 2026 ("先remain不扣吧").
-- Five listing-management units (the company lets them for a fee) had October utility bills charged to their owners,
-- though the owner workbook paid October without charging them: they are not on its 整体报告 and its OWNER PAYOUT sheet
-- reads 0 for them. Whether the rent passed to these owners was already cut by the bills is not recorded anywhere, so
-- until it is known the bills are not charged, as the workbook (RM 1,418.74 in all):
--   11-03 (A)  The Atrium      electricity 104.35, internet 188.70, water 12.00
--   13-03      The Atrium      electricity 62.65, internet 104.95, water 12.00
--   A-05-18    DORSETT         internet 86.55, water 36.00 (on payment request PRQ-2611-312, which still pays it)
--   A-25-08    Sunway          electricity 220.90, internet 104.95, water 57.45
--   C-10-09    SV2 Tower C&D   electricity 280.30, internet 94.34, water 53.60
-- Each bill is kept for the record only. A payment request still pays the whole bill (record-only bills are not cut by
-- an owner part, functions/_lib/utilityRequests.ts). Their October utilities are unlocked before this and locked again
-- after, so October takes the change (October carries nothing late, settings report.lateFrom).
-- Every row is checked first as it was on 1 Dec 2026 (its unit, kind, amount, months, charged to the owner, its payment
-- request, no O2 and no split; no October utilities lock on its unit), and one that changed stops it all. On an empty
-- database nothing changes.
-- REVERSAL: update pos.expenses set record_only = false where id in (the ids below);
set local search_path = pos;
set local lock_timeout = '5s';

create temp table exp_0418 (id text, unit_code text, category text, amount_sen integer, bill_month text, request_no text) on commit drop;
insert into exp_0418 values
  ('oct26-wb-11-03-a-electricity', '11-03 (A)', 'electricity', 10435, '2026-10', null),
  ('oct26-wb-11-03-a-internet', '11-03 (A)', 'internet', 18870, '2026-10', null),
  ('905aa42a-b1a4-41e4-90e1-a8229fa2b1ed', '11-03 (A)', 'water', 1200, '2026-09', null),
  ('oct26-wb-13-03-electricity', '13-03', 'electricity', 6265, '2026-10', null),
  ('oct26-wb-13-03-internet', '13-03', 'internet', 10495, '2026-10', null),
  ('2690d849-49bb-4a60-a822-502d768dc934', '13-03', 'water', 1200, '2026-09', null),
  ('oct26-wb-a-05-18-internet', 'A-05-18', 'internet', 8655, '2026-10', null),
  ('2e8b9189-0240-4159-acc7-0fb0fb41929b', 'A-05-18', 'water', 3600, '2026-10', 'PRQ-2611-312'),
  ('oct26-wb-a-25-08-electricity', 'A-25-08', 'electricity', 22090, '2026-10', null),
  ('7b09a340-a18d-4d89-b355-3d91ffb6dad9', 'A-25-08', 'internet', 10495, '2026-10', null),
  ('386dd9e0-9afc-473b-b753-358ebbe2407d', 'A-25-08', 'water', 5745, '2026-09', null),
  ('79621341-1dd9-4fb8-a273-d4f860ba7d10', 'C-10-09', 'electricity', 28030, '2026-10', null),
  ('4825fc7a-ca2a-4a0a-825f-34c1fabb05d4', 'C-10-09', 'internet', 9434, '2026-10', null),
  ('807f9bf1-7e01-4679-84e1-932e2dae7933', 'C-10-09', 'water', 5360, '2026-09', null);

do $$
declare
  found_n integer;
  bad text;
begin
  select count(*) into found_n from exp_0418 f join expenses e on e.id = f.id;
  if found_n = 0 then
    raise notice '0418: none of these bills is here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.id, ', ') into bad
    from exp_0418 f left join expenses e on e.id = f.id left join units u on u.id = e.unit_id
   where e.id is null or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code or e.category <> f.category
      or e.amount <> f.amount_sen or left(e.incurred_on::text, 7) <> f.bill_month or e.deduct_month <> '2026-10'
      or coalesce(e.record_only, false) or e.charge_to <> 'owner' or e.payment_request_no is distinct from f.request_no
      or e.split_of is not null or exists (select 1 from expenses x where x.split_of = e.id)
      or exists (select 1 from owner_adjustments o where o.expense_id = e.id);
  if bad is not null then raise exception '0418: not as checked on 1 Dec 2026: %', bad; end if;
  select string_agg(distinct f.unit_code, ', ') into bad
    from exp_0418 f join expenses e on e.id = f.id
    join owner_report_locks l on l.unit_id = e.unit_id and l.month = '2026-10' and l.stage = 'utilities';
  if bad is not null then raise exception '0418: October utilities are locked for % (unlock them first)', bad; end if;

  update expenses e set record_only = true from exp_0418 f where e.id = f.id;

  select string_agg(f.id, ', ') into bad from exp_0418 f join expenses e on e.id = f.id where not coalesce(e.record_only, false);
  if bad is not null then raise exception '0418: not record only as meant: %', bad; end if;
end $$;
