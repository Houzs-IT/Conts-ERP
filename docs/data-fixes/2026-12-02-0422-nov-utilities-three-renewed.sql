-- APPLIED to production on 2 Dec 2026 as migration 0422 (migrate-production.yml, --only=0422). Kept here, not in
-- migrations-pg: a one-off fix of 5 production bills; public.pos_migrations keeps its row. Checked after: the 5 bills are
-- on November's shared costs at their whole amounts (RM 1,417.82), and the three units have no outside-the-contract
-- O2 left.

-- 0422_nov_utilities_three_renewed: one-off data fix of November 2026 utilities, chew 2 Dec 2026 ("好，照样改").
-- The same fix as 0421, for three more Trion KL units whose contracts YUAN MIN renewed on 2 Dec 2026: A-29-02 (PS GRR,
-- now to 11 Nov 2027), B-64-10 (PS GRR, to 14 Dec 2027) and C-16-08 (PS, to 11 Nov 2027). Their bills scanned in
-- November fell outside the lapsed contracts, so each was kept for the record only and charged to the owner alone as an
-- O2 on 1 Nov 2026. Every period is now inside the contract, so each bill goes back on the unit's shared costs for
-- November, deducted before the split: 5 bills, RM 1,417.82 of O2 charges taken off.
--   A-29-02: electricity 230.15; water 42.13 (October, a late bill)
--   B-64-10: electricity 544.00
--   C-16-08: electricity 551.75; water 49.79 (October, a late bill)
-- Each bill:
--   - loses its outside-the-contract O2 charge, as Utility bills does when the owner's part is set to 0;
--   - takes the whole printed bill (the scan's bill_sen) as its amount, and is no longer record only.
-- The two October water bills were kept for the record in October, which the owner workbook paid without them. They go
-- to November as late bills (rolled), the month their O2 was in.
-- Every row is checked first as it was on 2 Dec 2026, and one that changed stops it all:
--   - unit, kind, amounts and month;
--   - its one O2 charge open, on no statement and in no lock;
--   - the unit's contract covering the bill's period;
--   - nothing locked for November, and no final November statement.
-- On an empty database nothing changes.
-- REVERSAL: run the create temp table and the insert below, then
--   insert into pos.owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state,
--       source, created_by, created_at, updated_at, expense_id)
--     select f.o2_id, f.owner_id, e.unit_id, 'charge', f.o2_sen, f.o2_desc, '2026-11-01', f.reference, 'open', 'manual',
--            f.created_by, f.created_at, f.created_at, f.expense_id
--       from nov26_renewed f join pos.expenses e on e.id = f.expense_id;
--   update pos.expenses e set amount = f.exp_sen, record_only = f.rec, deduct_month = f.from_month, rolled = f.rolled,
--       description = f.exp_desc
--     from nov26_renewed f where e.id = f.expense_id;
set local search_path = pos;
set local lock_timeout = '5s';

create temp table nov26_renewed (expense_id text, unit_code text, category text, exp_sen integer, rec boolean, from_month text,
  rolled boolean, bill_sen integer, period_from text, period_to text, exp_desc text, o2_id text, owner_id text, o2_sen integer,
  o2_desc text, reference text, created_by text, created_at text) on commit drop;
insert into nov26_renewed values
  ('4499b51e-2ae7-4a0b-8724-278e042b9519', 'A-29-02', 'electricity', 23015, true, '2026-11', false, 23015, '2026-10-07', '2026-11-06', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', 'efefdb20-461f-42a6-b92b-3fdb396837a0', 'wb-owner-19aa434cd72592ba', -23015, 'Electricity 07/10–06/11: 31 of 31 days outside the contract', '210316120110', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:24:06.191Z'),
  ('a0f523c1-c0ad-49ee-a445-1ce5a41fe3da', 'A-29-02', 'water', 4213, true, '2026-10', false, 4213, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', 'fd97b36f-00b2-438c-8518-1b503785828f', 'wb-owner-19aa434cd72592ba', -4213, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-A-29-02', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:10:10.307Z'),
  ('c8876f53-9a57-4db1-ae43-72a8a333d50e', 'B-64-10', 'electricity', 54400, true, '2026-11', false, 54400, '2026-10-09', '2026-11-08', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', '73725bc0-3292-418c-89cf-8ac38e3f7085', 'wb-owner-92f4b3f9887fcda2', -54400, 'Electricity 09/10–08/11: 31 of 31 days outside the contract', '210327469410', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:05:14.748Z'),
  ('f93d7e59-26ff-4cfa-81f7-d6b78bcb1765', 'C-16-08', 'electricity', 55175, true, '2026-11', false, 55175, '2026-10-07', '2026-11-06', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', '4f7f7049-8f10-411e-8753-975d9fa381ab', 'wb-owner-880116d6a24e66e7', -55175, 'Electricity 07/10–06/11: 31 of 31 days outside the contract', '210322116701', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:03:58.656Z'),
  ('2e549388-81b4-43e6-b6b4-bc9df2a728ca', 'C-16-08', 'water', 4979, true, '2026-10', false, 4979, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', '11ff8b30-00dc-4653-b462-ad774f43ed6b', 'wb-owner-880116d6a24e66e7', -4979, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-C-16-08', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:15:58.768Z');

do $$
declare
  found_n integer;
  bad text;
begin
  select count(*) into found_n from nov26_renewed f join expenses e on e.id = f.expense_id;
  if found_n = 0 then
    raise notice '0422: none of these bills is here (an empty database): nothing to do';
    return;
  end if;
  -- Every bill and its O2 charge as checked on 2 Dec 2026.
  select string_agg(f.unit_code || ' ' || f.category, ', ') into bad
    from nov26_renewed f
    left join expenses e on e.id = f.expense_id
    left join units u on u.id = e.unit_id
    left join utility_bill_scans s on s.expense_id = e.id
    left join owner_adjustments a on a.id = f.o2_id
   where e.id is null or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code or e.category <> f.category
      or e.amount <> f.exp_sen or coalesce(e.record_only, false) <> f.rec or e.deduct_month <> f.from_month or e.charge_to <> 'owner'
      or s.bill_sen is distinct from f.bill_sen or e.split_of is not null or exists (select 1 from expenses x where x.split_of = e.id)
      or a.id is null or a.expense_id is distinct from f.expense_id or a.kind <> 'charge' or a.amount <> f.o2_sen or a.state <> 'open'
      or a.statement_id is not null or left(a.occurred_on::text, 10) <> '2026-11-01'
      or (select count(*) from owner_adjustments o where o.expense_id = f.expense_id and o.kind = 'charge') <> 1;
  if bad is not null then raise exception '0422: not as checked on 2 Dec 2026: %', bad; end if;
  -- The unit's contract, as renewed on 2 Dec 2026, covers the bill's whole period.
  select string_agg(distinct f.unit_code, ', ') into bad
    from nov26_renewed f join expenses e on e.id = f.expense_id join units u on u.id = e.unit_id
    left join owner_contracts c on c.id = u.contract_id
   where c.id is null or left(c.starts_on::text, 10) > f.period_from or (c.ends_on is not null and left(c.ends_on::text, 10) < f.period_to);
  if bad is not null then raise exception '0422: the contract does not cover the bill: %', bad; end if;
  -- Nothing locked for November on these units, no O2 lock keeping a charge, and no final November statement.
  select string_agg(distinct f.unit_code, ', ') into bad
    from nov26_renewed f join expenses e on e.id = f.expense_id
    join owner_report_locks l on l.unit_id = e.unit_id and l.month = '2026-11';
  if bad is not null then raise exception '0422: November is locked for % (unlock it first)', bad; end if;
  select string_agg(f.o2_id, ', ') into bad from nov26_renewed f
   where exists (select 1 from owner_report_locks k where k.stage = 'o2'
                  and k.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', f.o2_id)));
  if bad is not null then raise exception '0422: an O2 lock keeps %', bad; end if;
  select string_agg(distinct f.unit_code, ', ') into bad
    from nov26_renewed f join owner_statements s on s.owner_id = f.owner_id and left(s.period_start::text, 7) = '2026-11'
   where s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0422: the November statement is final for %', bad; end if;

  delete from owner_adjustments a using nov26_renewed f where a.id = f.o2_id;
  update expenses e set amount = f.bill_sen, record_only = false, deduct_month = '2026-11', rolled = (f.from_month < '2026-11' or e.rolled),
         description = regexp_replace(e.description, ', [0-9]+ of [0-9]+ days in the contract$', '')
    from nov26_renewed f where e.id = f.expense_id;

  -- After: every bill on November's shared costs at its whole amount, with no O2 charge left.
  select string_agg(f.unit_code || ' ' || f.category, ', ') into bad
    from nov26_renewed f left join expenses e on e.id = f.expense_id
   where e.id is null or e.amount <> f.bill_sen or coalesce(e.record_only, false) or e.deduct_month <> '2026-11'
      or e.description ~ ' days in the contract$'
      or exists (select 1 from owner_adjustments o where o.expense_id = f.expense_id and o.kind = 'charge');
  if bad is not null then raise exception '0422: not where it was meant to go: %', bad; end if;
end $$;
