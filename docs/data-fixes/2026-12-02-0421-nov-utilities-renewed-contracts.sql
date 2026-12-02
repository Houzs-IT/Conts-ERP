-- APPLIED to production on 2 Dec 2026 as migration 0421 (migrate-production.yml, --only=0421). Kept here, not in
-- migrations-pg: a one-off fix of 28 production bills; public.pos_migrations keeps its row. Checked after: the 28 bills
-- are on November's shared costs at their whole amounts (RM 4,996.31), the ten units have no outside-the-contract O2
-- left, and B-13-11's two owner-paid credits stay.

-- 0421_nov_utilities_renewed_contracts: one-off data fix of November 2026 utilities, chew 2 Dec 2026 ("好，改回照分成").
-- Ten profit-sharing units had expired contracts when their bills were scanned in November. So each bill's days outside
-- the contract were charged to the owner alone, as an O2 on 1 Nov 2026, and a bill wholly outside was kept for the
-- record only. YUAN MIN renewed the ten contracts on 2 Dec 2026 (end dates moved on, start dates as before), so every
-- one of these bill periods is now inside the contract. Each bill goes back on the unit's shared costs for November,
-- deducted before the split like any bill inside a contract: 28 bills, RM 4,990.21 of O2 charges taken off.
--   Trion KL A-11-06, A-58-08, B-31-01, C-11-08, C-20-08, C-35-03: electricity, internet, water
--   Trion KL B-13-11: electricity, water. The owner paid both providers, so their credits stay.
--   LAVILE A2-21-03A: electricity, internet, water
--   RC B1-18-11: electricity; water, 2 of 31 days inside the contract: 3.31 shared + 47.94 O2, now 51.25 shared
--   RC B1-18-13: electricity, internet; water, the same: 2.79 shared + 40.49 O2, now 43.28 shared
-- Each bill:
--   - loses its outside-the-contract O2 charge, as Utility bills does when the owner's part is set to 0;
--   - takes the whole printed bill (the scan's bill_sen) as its amount, and is no longer record only;
--   - drops its "N of M days in the contract" note.
-- The eight October water bills were kept for the record in October, which the owner workbook paid without them. They
-- go to November as late bills (rolled), the month their O2 was in.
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
  ('dbc100dc-4865-4b9a-b054-9a13f1d6d152', 'A-11-06', 'electricity', 45970, true, '2026-11', false, 45970, '2026-10-07', '2026-11-06', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', 'c9bdd932-48b7-4736-a80d-230f7379bda2', 'wb-owner-923244ce83c68297', -45970, 'Electricity 07/10–06/11: 31 of 31 days outside the contract', '210310643104', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:24:41.439Z'),
  ('7fda02f6-f946-473c-8063-93600905a49c', 'A-11-06', 'internet', 9435, true, '2026-11', false, 9435, '2026-11-22', '2026-12-21', 'Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd))', 'acd8b7a2-f118-4570-887d-d0bf46cd5fc0', 'wb-owner-923244ce83c68297', -9435, 'Internet 22/11–21/12: 30 of 30 days outside the contract', '1076317658', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-23T03:37:50.485Z'),
  ('be2a5e12-8fce-4955-a127-f812e5a0682c', 'A-11-06', 'water', 4979, true, '2026-10', false, 4979, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', '701bf1bd-9f9d-4b7b-b74e-05f90a28f96e', 'wb-owner-923244ce83c68297', -4979, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-A-11-06', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:09:48.563Z'),
  ('175bd0d6-cc5a-4809-8a9a-36e821f0af89', 'A-58-08', 'electricity', 30180, true, '2026-11', false, 30180, '2026-10-07', '2026-11-06', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', '93ff7d68-5ff6-4414-8a71-760c6d25bec3', 'wb-owner-43039327d4bed259', -30180, 'Electricity 07/10–06/11: 31 of 31 days outside the contract', '210316703101', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:22:17.175Z'),
  ('225669c3-527a-42ab-b597-3226e20846a3', 'A-58-08', 'internet', 9435, true, '2026-11', false, 9435, '2026-11-16', '2026-12-15', 'Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd))', 'ac234062-9541-47a6-b7ab-aaa9a256e626', 'wb-owner-43039327d4bed259', -9435, 'Internet 16/11–15/12: 30 of 30 days outside the contract', '1077124103', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-20T04:09:15.731Z'),
  ('104936d2-28d8-426c-8b4d-e3f850a10883', 'A-58-08', 'water', 5362, true, '2026-10', false, 5362, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', 'b0ae0945-fee5-49a2-b198-55ef476ccdde', 'wb-owner-43039327d4bed259', -5362, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-A-58-08', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:11:08.534Z'),
  ('3f2f842e-5ec3-4395-822f-7ab6e46963cc', 'A2-21-03A', 'electricity', 50080, true, '2026-11', false, 50080, '2026-10-10', '2026-11-09', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', '2bdccabb-767e-41c0-895e-7b0c0133ca05', 'wb-owner-5987dd8a17401f07', -50080, 'Electricity 10/10–09/11: 31 of 31 days outside the contract', '210269913810', 'e55501e7-437e-46ae-ab65-824933eca9ba', '2026-11-16T03:28:24.914Z'),
  ('855dec75-de62-4d38-aca1-88ce551bc7ee', 'A2-21-03A', 'internet', 9435, true, '2026-11', false, 9435, '2026-10-07', '2026-11-06', 'Internet Nov 2026 (Maxis Broadband Sdn Bhd)', '38fecbe8-ef6f-4b63-89da-5f2f19b75696', 'wb-owner-5987dd8a17401f07', -9435, 'Internet 07/10–06/11: 31 of 31 days outside the contract', '5404353079', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-20T07:07:24.613Z'),
  ('dd137e13-1684-4677-9d2c-7c550ff1baef', 'A2-21-03A', 'water', 4979, true, '2026-10', false, 4979, '2026-09-30', '2026-10-31', 'Water Oct 2026 (PERBADANAN PENGURUSAN RESIDENSI LAVILE)', 'b7117496-8b38-4736-999a-09fd946e77ce', 'wb-owner-5987dd8a17401f07', -4979, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-A2-21-03A', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:02:32.592Z'),
  ('7d6e61cc-3534-4bfe-931b-36096ec4a1a3', 'B-13-11', 'electricity', 32245, true, '2026-11', false, 32245, '2026-10-09', '2026-11-08', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', '11afd0e0-b54c-4a9a-9dcf-fca949d7ce35', 'wb-owner-7448f06fc77b0857', -32245, 'Electricity 09/10–08/11: 31 of 31 days outside the contract', '210319625401', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:20:48.903Z'),
  ('9759dd9e-f5f8-4694-9423-ba63e00ea4f2', 'B-13-11', 'water', 5362, true, '2026-10', false, 5362, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', 'eac49265-b25c-46ee-9e81-80fca7c4bc3c', 'wb-owner-7448f06fc77b0857', -5362, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-B-13-11', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:11:46.171Z'),
  ('0884989f-3e99-4ca4-bb3b-dd4383cd680e', 'B-31-01', 'electricity', 37100, true, '2026-11', false, 37100, '2026-10-09', '2026-11-08', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', 'bb5795c5-75b6-4a5f-b0a3-5913910773c0', 'wb-owner-d7f6e455a4b4db67', -37100, 'Electricity 09/10–08/11: 31 of 31 days outside the contract', '210324058204', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:20:02.568Z'),
  ('e1b47897-2536-4662-9b91-072edd446f16', 'B-31-01', 'internet', 9435, true, '2026-11', false, 9435, '2026-11-19', '2026-12-18', 'Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd))', '8080804f-b802-4fe3-a7ac-65e17d0cba59', 'wb-owner-d7f6e455a4b4db67', -9435, 'Internet 19/11–18/12: 30 of 30 days outside the contract', '1076938420', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-20T04:08:13.464Z'),
  ('ca583a8a-2ed6-4eb2-a4be-58712f54d14c', 'B-31-01', 'water', 4213, true, '2026-10', false, 4213, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', '2f86de33-efff-4684-9e94-3b9442d787c9', 'wb-owner-d7f6e455a4b4db67', -4213, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-B-31-01', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:12:11.675Z'),
  ('501cc95a-6574-4879-bf15-27d28be3a0db', 'B1-18-11', 'electricity', 46630, true, '2026-11', false, 46630, '2026-10-04', '2026-11-03', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', '6d4e4d84-f330-40d7-b9da-c6d3dbe7d705', 'wb-owner-03ac094791681e80', -46630, 'Electricity 04/10–03/11: 31 of 31 days outside the contract', '210307089000', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-20T02:56:56.535Z'),
  ('3db012aa-eecc-4279-8851-aa7760f6a415', 'B1-18-11', 'water', 331, false, '2026-11', true, 5125, '2026-09-22', '2026-10-22', 'Water Oct 2026 (BS MANAGEMENT SDN BHD), 2 of 31 days in the contract', 'f870cc86-cc0b-4080-af10-c20fa7faa29a', 'wb-owner-03ac094791681e80', -4794, 'Water 22/09–22/10: 29 of 31 days outside the contract', 'WATER-B1-18-11', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:05:04.927Z'),
  ('e4c4e409-4a5c-405e-8b71-ccd13c65de20', 'B1-18-13', 'electricity', 47790, true, '2026-11', false, 47790, '2026-10-04', '2026-11-03', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', 'a9c6e452-40dd-4bc5-a65a-9e45b8cc3b3e', 'wb-owner-0578acdfbbbba4d6', -47790, 'Electricity 04/10–03/11: 31 of 31 days outside the contract', '210307060808', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-20T02:56:32.162Z'),
  ('b9b31b0c-1cda-4c24-8d5e-a898c5d5cf68', 'B1-18-13', 'internet', 13145, true, '2026-11', false, 13145, '2026-11-25', '2026-12-24', 'Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd))', '96d7d539-7748-4d14-bf63-433ff7e5c8c5', 'wb-owner-0578acdfbbbba4d6', -13145, 'Internet 25/11–24/12: 30 of 30 days outside the contract', '1080392440', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-26T04:24:25.658Z'),
  ('1f3d965b-0e17-408f-8288-7a30b20609e5', 'B1-18-13', 'water', 279, false, '2026-11', true, 4328, '2026-09-22', '2026-10-22', 'Water Oct 2026 (BS MANAGEMENT SDN BHD), 2 of 31 days in the contract', 'd27c828a-a8c6-47c5-a811-d7244670f823', 'wb-owner-0578acdfbbbba4d6', -4049, 'Water 22/09–22/10: 29 of 31 days outside the contract', 'WATER-B1-18-13', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:05:44.543Z'),
  ('92a6a62c-d79b-4ad1-a829-fe0c0518e96a', 'C-11-08', 'electricity', 23265, true, '2026-11', false, 23265, '2026-10-07', '2026-11-06', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', 'be4cf5cb-1bac-47bc-9d1d-c92b60505c7a', 'wb-owner-52c9a9ad8fca0ecd', -23265, 'Electricity 07/10–06/11: 31 of 31 days outside the contract', '210321936801', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:04:24.279Z'),
  ('b526aa8c-c040-433f-a3b3-6ffcac1b1c91', 'C-11-08', 'internet', 9435, true, '2026-11', false, 9435, '2026-11-16', '2026-12-15', 'Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd))', 'fc89b81b-4f36-463d-ab41-9a10d3ca6a4e', 'wb-owner-52c9a9ad8fca0ecd', -9435, 'Internet 16/11–15/12: 30 of 30 days outside the contract', '1077541785', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-17T02:46:45.556Z'),
  ('970e7be1-1523-425d-b223-00e2bf0e08a6', 'C-11-08', 'water', 4213, true, '2026-10', false, 4213, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', '985be11c-88dc-458a-a5a5-bcd1ff660c46', 'wb-owner-52c9a9ad8fca0ecd', -4213, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-C-11-08', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:15:37.690Z'),
  ('aaff4c0d-d853-4b15-a204-bab316636dc2', 'C-20-08', 'electricity', 31795, true, '2026-11', false, 31795, '2026-10-07', '2026-11-06', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', '7b8107e3-76c3-48f1-9fd3-95b4af628282', 'wb-owner-79c17f7c5ac99569', -31795, 'Electricity 07/10–06/11: 31 of 31 days outside the contract', '210322518207', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:03:28.116Z'),
  ('44921c49-b169-4cfc-b7de-5c2345517f6b', 'C-20-08', 'internet', 9435, true, '2026-11', false, 9435, '2026-11-25', '2026-12-24', 'Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd))', '93526251-c192-4296-8f1e-48dd4e22443a', 'wb-owner-79c17f7c5ac99569', -9435, 'Internet 25/11–24/12: 30 of 30 days outside the contract', '1076772217', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-26T04:23:23.512Z'),
  ('c0a1f1ac-6d97-4d15-a437-11e79e2099e1', 'C-20-08', 'water', 4979, true, '2026-10', false, 4979, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', '6438908b-9bf1-4a6d-97fa-14465d8fa6f2', 'wb-owner-79c17f7c5ac99569', -4979, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-C-20-08', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:16:22.152Z'),
  ('51e75658-254b-4941-b8db-d29b621fce10', 'C-35-03', 'electricity', 27250, true, '2026-11', false, 27250, '2026-10-07', '2026-11-06', 'Electricity Nov 2026 (Tenaga Nasional Berhad)', 'b103fcc9-c0a8-4f32-b1b5-1dbc850beec4', 'wb-owner-f8e6660e302e2b23', -27250, 'Electricity 07/10–06/11: 31 of 31 days outside the contract', '210323077205', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:02:57.838Z'),
  ('4ecca5aa-e4cb-4887-bd69-ae3f4a253b8e', 'C-35-03', 'internet', 9435, true, '2026-11', false, 9435, '2026-11-25', '2026-12-24', 'Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd))', '942a0700-c3cd-467d-805a-4f7f1341bfb6', 'wb-owner-f8e6660e302e2b23', -9435, 'Internet 25/11–24/12: 30 of 30 days outside the contract', '1076178910', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-26T04:22:56.737Z'),
  ('b0caeb97-a9d4-48e0-a81a-c644d12894b7', 'C-35-03', 'water', 4596, true, '2026-10', false, 4596, '2026-09-30', '2026-10-31', 'Water Oct 2026 (Perbadanan Pengurusan Trion @ KL)', '69a8328b-7fd9-4847-818a-384ddc152eb0', 'wb-owner-f8e6660e302e2b23', -4596, 'Water 30/09–31/10: 32 of 32 days outside the contract', 'WATER-C-35-03', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:16:38.997Z');

do $$
declare
  found_n integer;
  bad text;
begin
  select count(*) into found_n from nov26_renewed f join expenses e on e.id = f.expense_id;
  if found_n = 0 then
    raise notice '0421: none of these bills is here (an empty database): nothing to do';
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
  if bad is not null then raise exception '0421: not as checked on 2 Dec 2026: %', bad; end if;
  -- The unit's contract, as renewed on 2 Dec 2026, covers the bill's whole period.
  select string_agg(distinct f.unit_code, ', ') into bad
    from nov26_renewed f join expenses e on e.id = f.expense_id join units u on u.id = e.unit_id
    left join owner_contracts c on c.id = u.contract_id
   where c.id is null or left(c.starts_on::text, 10) > f.period_from or (c.ends_on is not null and left(c.ends_on::text, 10) < f.period_to);
  if bad is not null then raise exception '0421: the contract does not cover the bill: %', bad; end if;
  -- Nothing locked for November on these units, no O2 lock keeping a charge, and no final November statement.
  select string_agg(distinct f.unit_code, ', ') into bad
    from nov26_renewed f join expenses e on e.id = f.expense_id
    join owner_report_locks l on l.unit_id = e.unit_id and l.month = '2026-11';
  if bad is not null then raise exception '0421: November is locked for % (unlock it first)', bad; end if;
  select string_agg(f.o2_id, ', ') into bad from nov26_renewed f
   where exists (select 1 from owner_report_locks k where k.stage = 'o2'
                  and k.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', f.o2_id)));
  if bad is not null then raise exception '0421: an O2 lock keeps %', bad; end if;
  select string_agg(distinct f.unit_code, ', ') into bad
    from nov26_renewed f join owner_statements s on s.owner_id = f.owner_id and left(s.period_start::text, 7) = '2026-11'
   where s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0421: the November statement is final for %', bad; end if;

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
  if bad is not null then raise exception '0421: not where it was meant to go: %', bad; end if;
end $$;
