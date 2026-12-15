-- APPLIED to production on 1 Dec 2026 as migration 0416 (migrate-production.yml, --only=0416). Kept here, not in
-- migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. Checked after: no open O2 is
-- dated in October any more (the 22 are dated 1 Nov 2026, still open; October keeps the 44 the workbook settled and
-- the 5 held debts); A-31-05's water bill is deducted in November. October O2 was then locked for all 129 units on
-- the list, and A-31-05's October utilities.

-- 0416_oct_o2_scanned_to_november: one-off data fix of the October 2026 owner report, chew 1 Dec 2026 ("O2， 跟多是
-- 根据几时记录就扣在当月的report"; "帮我核对" the October O2; A-31-05's water: "可能是迟收到单").
-- October was paid from the owner workbook on 9 Nov 2026; its O2 lines are settled as paid by it (0410). 22 owner
-- adjustments (O2) are still open and dated 1 Oct 2026: Scan bills made them between 17 and 25 Nov 2026 with October
-- water and electricity bills (19 charge the days outside the contract, 3 give back a bill the owner paid). The
-- workbook's October has none of them: what it gave back in October were September's bills. Like the 19 of 0411, each
-- goes on the report of the month it was recorded in, November: dated 1 Nov 2026 (net RM -635.38: RM 139.41 given
-- back, RM 774.79 charged). The charges on units whose contract has run out wait on chew's new contract dates
-- (reports/owner-contracts-expired-oct26.xlsx); this only moves them out of October.
-- A-31-05's water bill of 27 Sep-27 Oct (RM 36.00, scanned 25 Nov) was charged RM 1.16 for its one day in the
-- contract, deducted in October, and RM 34.84 for the 30 days before it (one of the 22). The workbook's October has
-- neither: a late bill, it is deducted in November, the month it was scanned, as any late scanned bill now is.
-- Every row is checked first as it was on 1 Dec 2026 (each adjustment open, on no statement, dated 1 Oct 2026, made in
-- November, its unit, amount, kind and bill; the bill's unit, amount and month; no O2 lock in October or November, no
-- utilities lock on A-31-05 in either), and one that changed stops it all. On an empty database nothing changes.
-- REVERSAL: update pos.owner_adjustments set occurred_on = '2026-10-01' where id in (the ids below);
--           update pos.expenses set deduct_month = '2026-10', rolled = false where id = '4649744a-e694-41d5-b43d-1dda4de33ffe';
set local search_path = pos;
set local lock_timeout = '5s';

create temp table o2_0416 (id text, unit_code text, amount_sen integer, kind text, expense_id text) on commit drop;
insert into o2_0416 values
  ('701bf1bd-9f9d-4b7b-b74e-05f90a28f96e', 'A-11-06', -4979, 'charge', 'be2a5e12-8fce-4955-a127-f812e5a0682c'),
  ('65c60664-33b0-4fb3-864e-bba9fb7df516', 'A-20-05', -3830, 'charge', 'd8d46e2b-b9a7-4781-8211-f36df8bbc111'),
  ('fd97b36f-00b2-438c-8518-1b503785828f', 'A-29-02', -4213, 'charge', 'a0f523c1-c0ad-49ee-a445-1ce5a41fe3da'),
  ('ae9d1dfa-cc43-49fe-a46d-b32bb09410b9', 'A-31-05', -3484, 'charge', '4649744a-e694-41d5-b43d-1dda4de33ffe'),
  ('c6b197a6-8165-4433-8af0-ace0dfdde14a', 'A-32-02', -3447, 'charge', '09c8a401-30dc-4134-bec9-8077f854942e'),
  ('b0ae0945-fee5-49a2-b198-55ef476ccdde', 'A-58-08', -5362, 'charge', '104936d2-28d8-426c-8b4d-e3f850a10883'),
  ('b7117496-8b38-4736-999a-09fd946e77ce', 'A2-21-03A', -4979, 'charge', 'dd137e13-1684-4677-9d2c-7c550ff1baef'),
  ('eac49265-b25c-46ee-9e81-80fca7c4bc3c', 'B-13-11', -5362, 'charge', '9759dd9e-f5f8-4694-9423-ba63e00ea4f2'),
  ('f13895da-75be-4ff0-834a-8d358204f2e9', 'B-13-11', 5362, 'credit', '9759dd9e-f5f8-4694-9423-ba63e00ea4f2'),
  ('249eaf74-dc1c-4119-9f95-7dc861aebe28', 'B-13A-07', -650, 'charge', '191e2a35-ede0-4899-9ebd-313c2e0b3948'),
  ('3a25942b-427c-4816-a4c7-bf85dfde67ff', 'B-13A-07', -390, 'charge', 'fc0e9432-8b1f-443b-a03a-4a1590f4b9a5'),
  ('22de6400-ca7a-45e4-8002-8b37b31ba522', 'B-22-03A', -5360, 'charge', '9a046231-585e-43a7-94c5-0c727a30861d'),
  ('2f86de33-efff-4684-9e94-3b9442d787c9', 'B-31-01', -4213, 'charge', 'ca583a8a-2ed6-4eb2-a4be-58712f54d14c'),
  ('f870cc86-cc0b-4080-af10-c20fa7faa29a', 'B1-18-11', -4794, 'charge', '3db012aa-eecc-4279-8851-aa7760f6a415'),
  ('d27c828a-a8c6-47c5-a811-d7244670f823', 'B1-18-13', -4049, 'charge', '1f3d965b-0e17-408f-8288-7a30b20609e5'),
  ('985be11c-88dc-458a-a5a5-bcd1ff660c46', 'C-11-08', -4213, 'charge', '970e7be1-1523-425d-b223-00e2bf0e08a6'),
  ('11ff8b30-00dc-4653-b462-ad774f43ed6b', 'C-16-08', -4979, 'charge', '2e549388-81b4-43e6-b6b4-bc9df2a728ca'),
  ('6438908b-9bf1-4a6d-97fa-14465d8fa6f2', 'C-20-08', -4979, 'charge', 'c0a1f1ac-6d97-4d15-a437-11e79e2099e1'),
  ('4ac9a00c-57a2-4a54-bde4-991eb89f5ccd', 'C-30-10 (A)', 4979, 'credit', '61092893-8ed0-4288-b3e7-ef4c84405449'),
  ('69a8328b-7fd9-4847-818a-384ddc152eb0', 'C-35-03', -4596, 'charge', 'b0caeb97-a9d4-48e0-a81a-c644d12894b7'),
  ('9359d421-4957-4b13-a705-2f64b2d30bef', 'S-34-11', -3600, 'charge', 'd6455bfc-1e11-4141-9d40-53ddbc8f5888'),
  ('0bb638de-0859-4fe6-86c0-42cb0daa403d', 'S-34-11', 3600, 'credit', 'd6455bfc-1e11-4141-9d40-53ddbc8f5888');

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from o2_0416 f join owner_adjustments a on a.id = f.id;
  if found_n = 0 then
    raise notice '0416: none of these owner adjustments is here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.id, ', ') into bad
    from o2_0416 f left join owner_adjustments a on a.id = f.id left join units u on u.id = a.unit_id
   where a.id is null or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code or a.amount <> f.amount_sen
      or a.kind <> f.kind or a.state <> 'open' or a.statement_id is not null or a.occurred_on <> '2026-10-01'
      or a.created_at < '2026-11-01' or a.expense_id is distinct from f.expense_id;
  if bad is not null then raise exception '0416: adjustment not as checked on 1 Dec 2026: %', bad; end if;
  select string_agg(distinct f.unit_code, ', ') into bad
    from o2_0416 f join owner_adjustments a on a.id = f.id
    join owner_report_locks l on l.stage = 'o2'
     and ((l.unit_id = a.unit_id and l.month in ('2026-10', '2026-11'))
       or l.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', a.id)));
  if bad is not null then raise exception '0416: an O2 lock covers %', bad; end if;
  if not exists (select 1 from expenses e where e.id = '4649744a-e694-41d5-b43d-1dda4de33ffe' and e.unit_id = 'wb-unit-astrum-a3105'
                   and e.category = 'water' and e.amount = 116 and e.deduct_month = '2026-10' and e.charge_to = 'owner' and not e.record_only) then
    raise exception '0416: A-31-05''s water bill is not as checked on 1 Dec 2026';
  end if;
  if exists (select 1 from owner_report_locks l where l.unit_id = 'wb-unit-astrum-a3105' and l.stage = 'utilities' and l.month in ('2026-10', '2026-11')) then
    raise exception '0416: utilities are locked for A-31-05 in October or November';
  end if;

  update owner_adjustments a set occurred_on = '2026-11-01', updated_at = stamp from o2_0416 f where a.id = f.id;
  update expenses set deduct_month = '2026-11', rolled = true where id = '4649744a-e694-41d5-b43d-1dda4de33ffe';

  select string_agg(f.id, ', ') into bad from o2_0416 f join owner_adjustments a on a.id = f.id
   where a.occurred_on <> '2026-11-01' or a.state <> 'open' or a.statement_id is not null;
  if bad is not null then raise exception '0416: not dated in November as meant: %', bad; end if;
  if not exists (select 1 from expenses where id = '4649744a-e694-41d5-b43d-1dda4de33ffe' and deduct_month = '2026-11') then
    raise exception '0416: A-31-05''s water bill is not deducted in November';
  end if;
end $$;
