-- APPLIED to production on 4 Dec 2026 (18:34 Malaysian time) as migration 0447 (migrate-production.yml, --only=0447,
-- the dry run first), after #1559's code was deployed. Kept here, not in migrations-pg: a one-off change of production
-- rows; public.pos_migrations keeps its row.
-- It moved exactly the 45 bills the REVERSAL below lists (RM 2,307.22 on 42 units: 40 water, 5 internet) and dated the
-- 3 owner lines 1 Nov 2026 (B-13-11 credit RM 49.79, B-56-05 credit RM 26.81, B-13A-07 charge RM 4.78).
-- Checked after: the 45 bills are deducted in November 2026, not as late bills; the 3 owner lines are open, on no
-- statement, dated 1 Nov 2026; the 10 bills whose November Utilities were already locked (RM 492.28) are still December's
-- late bills; no utility bill had been scanned since the deploy. November 2026's Unit report shows Utilities of
-- RM 238.42 for B-04-11 (its internet RM 104.95 and water RM 19.15 back) and RM 687.38 for B1-18-11 (its internet
-- RM 131.45 and water RM 38.38 back).
--
-- 0447_november_bills_in_november: November 2026 utility bills scanned in December go back on November's statement
-- where November is not closed for their unit (chew, 4 Dec 2026, on B-04-11's November internet missing from
-- November's Unit report: "为什么没有算internet？"; told it went on December as a late bill, as it was scanned on 3 Dec:
-- "如果我report 还没有close 就放去那个月吧").
--
-- Why: from 1 Dec 2026 (#1407) a bill scanned after its own month was charged in the month it was scanned, the owner
-- workbook's way. With this change (src/lib/deductMonth.ts chargeMonth) a scanned bill stays in its own month while
-- that month is not closed for its unit: not final for its owner, and its Utilities not locked on the Unit report. A
-- bill whose own month is closed is still a late bill, charged in the month it is scanned. This moves the bills already
-- scanned the old way.
--
-- What it moves, as production is when it runs:
--   - a utility bill that was scanned (utility_bill_scans), dated in November 2026, recorded from 1 Dec 2026 (Malaysian
--     time), deducted in December 2026 as a late bill, not split with another unit;
--   - whose unit's November 2026 is not closed: the owner's November statement not finalised, sent or paid, and no
--     November Utilities lock on the unit.
--   It is deducted in November 2026 and is no longer late. Its owner lines go with it: open and dated 1 Dec 2026 by the
--   scan, they are dated 1 Nov 2026 (the owner paid the bill: the credit back; days outside the contract: the charge).
-- A bill whose unit has November's Utilities locked stays in December as a late bill: that report is closed.
-- Nothing else changes: amounts, words, references, periods, scans and payment requests.
--
-- On production at 18:00 on 4 Dec 2026 (read only):
--   - 45 bills on 42 units, RM 2,307.22: 40 water and 5 internet. Among them, B-04-11's internet (RM 104.95) and water
--     (RM 19.15).
--   - Three have an owner line: B-13-11 and B-56-05, water the owner paid (credits of RM 49.79 and 26.81); B-13A-07,
--     water with 25 of its 34 days outside the contract (a charge of RM 4.78).
--   - Ten more (RM 492.28) stay in December: their units' November Utilities were locked on 4 Dec 2026.
--   No lock keeps any of them, and November 2026 is final for none of their owners.
--   Finance kept locking November's Utilities that day, so the list is the one the apply notices give.
--
-- It stops, changing nothing, if:
--   - a lock keeps a bill it would move, or one of their owner lines;
--   - one of their owner lines is not open, is on a statement, is dated other than 1 Dec 2026, or counts on a unit
--     whose November O2 is locked;
--   - December 2026 is final for one of their owners.
-- An empty database, or one with nothing left to move, is left alone. The notices list every bill and owner line it
-- moves, with each line's updated_at before.
--
-- REVERSAL, for the 45 bills and three owner lines above; a bill or line the apply notices list beyond these is put
-- back the same way (its updated_at from the notice):
--   update pos.expenses set deduct_month = '2026-12', rolled = true where id in (
--     '0b948a4e-8079-4850-81e8-1cabbbe7a363', '145759b3-876d-48f7-9848-4d392b9422d3', '173897f7-f4d9-410b-a09c-485ccf235996',
--     '29460c99-ca74-45b1-add9-3da11f441f3a', '43e1a557-58f7-477e-8724-088f857de8d8', '5495f0fc-4751-4960-999f-4c7ac1560e98',
--     '5c1f59ec-3631-476c-a69b-0b5302bf7c78', '61b348cb-1f44-44a0-aa8d-0f86ec6c5c67', '675ecc00-7ea1-4402-82f3-532e8cee33d2',
--     '6de3da6e-55ae-4d56-bb4a-ee7ceaed6ca2', '7377a91b-0310-46d7-829c-6fa8c3ec61f9', '78d6c488-8eff-4776-9171-f585f420151e',
--     '7e52e2e2-a7d1-4ad5-b045-e752b7f73393', '7faf2432-f1db-4b61-834f-cdcd88f7f242', '8197e0a0-007e-44ae-ac1b-6bc907ea3953',
--     '83025baa-9d96-4acc-a1ff-ce000c4695fa', '84ba3ac7-20dc-411f-9798-f1cf90fb0540', '8a924c49-7239-4056-bb74-bc6f08328b06',
--     '8bf5b61e-4497-4e09-9436-0615362aea6c', '8e0e8a86-a305-4485-8929-f1d7e6c4fee9', '8ef923dc-4f89-488e-be08-cb476bec229a',
--     '9557ccbb-2aa4-4e03-9192-c0833ff45833', '9fbd24ee-74cd-44f8-bc57-941bd0c86029', 'a44f977e-95be-4b53-a9c0-bfc32ee9463c',
--     'ab09e69a-6757-46ee-9a28-2c9e2ff257f9', 'af8db07f-a368-4d20-b42f-9d8159d10b17', 'baefeedb-6de1-4d5b-ad1b-a46cbed99880',
--     'c0103c72-b8a3-4493-95f6-59d6f69ca174', 'c74f7232-7fb5-4d11-8cd3-972c8395a7d1', 'c7cf4e1f-786e-41d7-9bef-195e7428c5f7',
--     'cb969f0f-41f0-4544-9f20-217f1509883b', 'ccbf58b8-8f05-40d4-b990-f2a7ca79f22c', 'cd6790ff-49d2-445e-a92c-52d9b3f92435',
--     'd0bb9e83-4af6-4f5b-bf94-50814cc4e626', 'da7071cb-3746-449d-8b05-499f4504c68e', 'dde935a4-13eb-4299-b9d4-f58a44fac868',
--     'e05245ef-d9c8-4d81-82a2-a885efcd23ec', 'e111b256-bf75-491e-a69b-681eb7851f30', 'e5fed875-d1af-4bd3-9641-5e3590c5ab94',
--     'e8476344-222e-487f-b21c-796147b25ad7', 'efeeb462-5d8c-4ffc-ae52-c17820d0a2f8', 'f76705d5-a4b0-4adb-b076-90ba7fe9a01b',
--     'f79762d2-4f5e-4721-b639-455b6fe1c677', 'fcfcf4d4-27aa-4ef5-88e7-231cf6c71abc', 'ffbc9269-19bb-4e8c-8431-e86b13c3220b');
--   update pos.owner_adjustments set occurred_on = '2026-12-01', updated_at = '2026-12-02T02:50:14.580Z' where id = 'a923fe2b-e90d-4876-ac44-f4a2487e7419';
--   update pos.owner_adjustments set occurred_on = '2026-12-01', updated_at = '2026-12-02T03:29:10.987Z' where id = '789264ec-3d0c-4854-bb7c-c8f4dfe0cd43';
--   update pos.owner_adjustments set occurred_on = '2026-12-01', updated_at = '2026-12-02T02:58:33.663Z' where id = 'dd4ef029-ec64-4132-a40e-fe38bb56363e';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0447, dry run first, after
-- this change is deployed (so no more bills are scanned the old way).
set local search_path = pos;
set local lock_timeout = '5s';

-- The bills to move, as production is now.
create temp table c0447 on commit drop as
select e.id, e.unit_id, u.owner_id, coalesce(nullif(u.unit_code, ''), u.unit_number, e.unit_id) as unit_code, e.category, e.amount
from expenses e join units u on u.id = e.unit_id
where e.category in ('electricity', 'water', 'internet', 'sewerage')
  and e.incurred_on >= '2026-11-01' and e.incurred_on <= '2026-11-30'
  and e.deduct_month = '2026-12' and e.rolled
  and e.created_at >= '2026-11-30T16:00:00'
  and exists (select 1 from utility_bill_scans s where s.expense_id = e.id)
  and e.split_of is null and not exists (select 1 from expenses x where x.split_of = e.id)
  and not exists (select 1 from owner_statements s where s.owner_id = u.owner_id and s.period_start = '2026-11-01'
    and s.state in ('finalised', 'sent', 'paid'))
  and not exists (select 1 from owner_report_locks k where k.unit_id = e.unit_id and k.month = '2026-11' and k.stage = 'utilities');

-- Their owner lines.
create temp table l0447 on commit drop as
select a.id, a.expense_id, a.owner_id, coalesce(a.unit_id, c.unit_id) as unit_id, c.unit_code, a.kind, a.amount, a.state,
  a.statement_id, a.occurred_on, a.updated_at
from owner_adjustments a join c0447 c on c.id = a.expense_id;

do $$
declare
  bad text;
  n_bills int;
  n_lines int;
  sen bigint;
  r record;
begin
  select count(*), coalesce(sum(amount), 0) into n_bills, sen from c0447;
  if n_bills = 0 then
    raise notice '0447: no November 2026 bill to move (an empty database, or already done)';
    return;
  end if;

  -- A lock keeps none of them, bill or owner line.
  select string_agg(distinct k.unit_id || ' ' || k.month || ' ' || k.stage, ', ') into bad
  from owner_report_locks k
  where exists (select 1 from c0447 c where k.frozen::text like '%' || c.id || '%')
     or exists (select 1 from l0447 l where k.frozen::text like '%' || l.id || '%');
  if bad is not null then
    raise exception '0447: a lock keeps a bill or owner line this would move: %', bad;
  end if;

  -- Their owner lines are open, on no statement, dated 1 Dec 2026 as the scan dated them, and count on a unit whose
  -- November O2 is open, for an owner whose November is not final.
  select string_agg(l.unit_code || ' ' || l.kind || ' ' || l.amount || ' ' || l.state || ' ' || coalesce(l.statement_id, '-')
    || ' ' || l.occurred_on, '; ') into bad
  from l0447 l
  where l.state <> 'open' or l.statement_id is not null or l.occurred_on <> '2026-12-01'
     or exists (select 1 from owner_report_locks k where k.unit_id = l.unit_id and k.month = '2026-11' and k.stage = 'o2')
     or exists (select 1 from owner_statements s where s.owner_id = l.owner_id and s.period_start = '2026-11-01'
       and s.state in ('finalised', 'sent', 'paid'));
  if bad is not null then
    raise exception '0447: an owner line is not as checked: %', bad;
  end if;

  -- December is final for none of their owners (it cannot be yet: a bill on a final statement never moves).
  select string_agg(distinct c.unit_code, ', ') into bad
  from c0447 c join owner_statements s on s.owner_id = c.owner_id
  where s.period_start = '2026-12-01' and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then
    raise exception '0447: December 2026 is final for the owner of %', bad;
  end if;

  for r in select c.unit_code, c.category, c.amount, c.id from c0447 c order by c.unit_code, c.category, c.id loop
    raise notice '0447: % % RM % (%): to November 2026', r.unit_code, r.category, to_char(r.amount / 100.0, 'FM999,990.00'), r.id;
  end loop;
  for r in select l.unit_code, l.kind, l.amount, l.id, l.updated_at from l0447 l order by l.unit_code, l.id loop
    raise notice '0447: % owner line, % RM % (%, updated_at was %): dated 1 Nov 2026', r.unit_code, r.kind,
      to_char(r.amount / 100.0, 'FM999,990.00'), r.id, r.updated_at;
  end loop;

  update expenses e set deduct_month = '2026-11', rolled = false from c0447 c where e.id = c.id;
  update owner_adjustments a set occurred_on = '2026-11-01',
    updated_at = to_char(clock_timestamp() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  from l0447 l where a.id = l.id;

  -- The expenses trigger leaves them in November: none of their units has November's Utilities locked.
  select string_agg(c.unit_code || ' ' || c.category || ' ' || e.deduct_month, ', ') into bad
  from c0447 c join expenses e on e.id = c.id
  where e.deduct_month <> '2026-11' or e.rolled;
  if bad is not null then
    raise exception '0447: not on November after the update: %', bad;
  end if;
  select count(*) into n_lines from owner_adjustments a join l0447 l on l.id = a.id where a.occurred_on = '2026-11-01';
  if n_lines <> (select count(*) from l0447) then
    raise exception '0447: an owner line was not dated 1 Nov 2026';
  end if;

  raise notice '0447: % bills (RM %) are on November 2026 again, % owner lines dated 1 Nov 2026', n_bills,
    to_char(sen / 100.0, 'FM999,990.00'), n_lines;
end
$$;
