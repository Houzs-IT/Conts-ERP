-- APPLIED to production on 3 Dec 2026 as migration 0428 (migrate-production.yml, --only=0428). Kept here, not in
-- migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. Checked after: 66 owner charges
-- clean-0428-*, RM 5,715.00, all deducted in November 2026, none rolled; each of the 66 cleaning jobs carries one
-- charge; the Cleaning P&L's November cleaning jobs not charged to the owner went from 68 to 2 (D-38-07 of 24 Nov,
-- 08-07's second deep clean of 19 Nov).

-- REVERSAL: delete from pos.expenses where id like 'clean-0428-%';
--
-- 0428_nov_1_2_clean_charges: charge the owners for 66 cleaning jobs of 1-2 November 2026 that were never charged.
-- chew, 3 Dec 2026: "补收".
--
-- These 66 basic cleans (turnover after a check-out, on 63 units) were done on 1 and 2 November, at the hand-over from
-- the owner workbook to Property OS. On 2 Nov 2026, before go-live, they were closed in bulk as not charged: the 41 of
-- 1 Nov as "old imported data closed as complete, not charged", the 25 of 2 Nov as "closed before go-live, not
-- charged". The workbook charged October only (its cleaning ends on 31 Oct, migration 0415) and there is no November
-- workbook, so neither side charged them. Checked on 3 Dec 2026: no owner charge on the job, no other cleaning charge on
-- the unit that day or any unlinked one in November, no owner adjustment for them, no line on an owner statement.
--
-- Each is charged as a clean finished today is (functions/_lib/cleaning.ts chargeClean): category cleaning, "Basic
-- clean", the job's own price (pos.tasks.amount, set by 0426 from the price list in force on its day), dated on the
-- clean's own day, charged to the owner, linked to its job, deducted in November 2026. Id clean-0428-<task id>.
-- In all RM 5,715.00: RM 3,480.00 for the 41 of 1 Nov and RM 2,235.00 for the 25 of 2 Nov.
--
-- Pre-checks, as on 3 Dec 2026: each job is a finished basic clean of its unit and day at that price, with no charge;
-- the unit has no other cleaning charge that day; November is neither locked (any stage) for the unit nor final for its
-- owner. One that changed stops it all. On an empty database (none of the jobs exists) nothing changes.
-- After: each job carries one owner charge at its price, deducted in November, none rolled.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0428, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table cl_0428 (task_id text primary key, unit_id text not null, unit_code text not null, day text not null, amount_sen integer not null) on commit drop;
insert into cl_0428 values
  ('52c082fc-2e3b-42c7-83dc-425304237954', 'hp-unit-691bdb2049108e03a4e4e725', '08-07', '2026-11-01', 8000),
  ('16af49aa-1e19-41ce-86e1-eacc55185220', 'hp-unit-692fda5a437dec03d5481078', '15-3A', '2026-11-01', 8000),
  ('62f1073d-2f9e-4b54-8fc3-55bc68a40d6b', 'hp-unit-6a8800da99c3ac047fd354cf', 'A-26-03A', '2026-11-01', 10000),
  ('358455c9-f235-4086-ac39-72f6c73be1fb', 'hp-unit-6a2fb493a6f2c80d4519abd4', 'A-39-01', '2026-11-01', 10000),
  ('0a264dc5-8490-4423-a91a-95ac407bd5c2', 'hp-unit-69e602e5d1f1ac31ef841ded', 'A-47-12', '2026-11-01', 10000),
  ('375df448-0c8d-4a8a-bd41-c8fb257508e1', 'hp-unit-691ae827ae109b29b2e64e2e', 'A2-21-03A', '2026-11-01', 10000),
  ('eb3c4eae-a3c6-43e7-82a7-c79e6cdfbb56', 'hp-unit-699ecca059bcec03f17bfd12', 'B-04-11', '2026-11-01', 8500),
  ('460c3201-0785-4c33-9c3f-1ca896d93774', 'hp-unit-691b0c19453057039266ac8e', 'B-13-11', '2026-11-01', 8000),
  ('8234bec9-4c28-4ee4-845e-6dbd007c1526', 'hp-unit-6a2fb4dc52b7763556743387', 'B-19-12', '2026-11-01', 8000),
  ('4b101ec9-0531-4b2f-b040-5b17b5a9bd92', 'hp-unit-691ae3e4453057039247a3d7', 'B-26-03A', '2026-11-01', 8000),
  ('359d0468-da16-4e46-aa0f-3a0ceea5cc82', 'hp-unit-691bd24ed1277103a2064f63', 'B-32-02', '2026-11-01', 8000),
  ('c32198c0-103f-48ec-8ea2-913fa4b010b6', 'hp-unit-691ae6a5ea2bca03be2be478', 'B-33-02', '2026-11-01', 6500),
  ('f77fe6e0-7dbf-4ed6-8593-2bb2cb16bce4', 'hp-unit-691ae43e7c036403937d60c7', 'B-33-06', '2026-11-01', 8000),
  ('7e8ac83b-6632-4878-8dc6-5df3f0c7ec10', 'hp-unit-691ae4cc4530570392487cd0', 'B-38-03A', '2026-11-01', 8000),
  ('d2cefd4e-0b1f-40e3-aefc-dc68d9911740', 'hp-unit-691ae658e8e36203e7793825', 'B-50-03', '2026-11-01', 8000),
  ('61a504a3-9b6d-421f-87a9-e27e506038fd', 'hp-unit-691bd510d1277103a208a8db', 'B-52-05', '2026-11-01', 8000),
  ('838f42d3-d40c-472a-a37f-576618cdaebf', 'hp-unit-691bd550e2a5ef03db402275', 'B-56-05', '2026-11-01', 8000),
  ('7fccb827-f81a-48e4-aa49-2e250c723290', 'hp-unit-691bd820e2a5ef03db423a8b', 'B-56-06 (A)', '2026-11-01', 8000),
  ('93c98bab-39aa-4c6e-a47d-4120eb12d9f7', 'hp-unit-691bd58ffda641039d93f95b', 'B-57-06', '2026-11-01', 8000),
  ('9f0c73c1-b1bd-4d05-a903-9f9b8dcc460d', 'hp-unit-691bd5d8e2a5ef03db40642d', 'B-64-10', '2026-11-01', 8000),
  ('84bdd384-7e42-4704-9b6a-414fdc110d15', 'hp-unit-691b0266ea2bca03be418684', 'B1-18-13', '2026-11-01', 8000),
  ('b4756761-fea0-45c5-811c-365a8c438c41', 'hp-unit-6a686a1561e7fb03c5ba6ec4', 'C-10-13', '2026-11-01', 8000),
  ('a26df78d-b8a8-482c-9afb-326a32857d31', 'hp-unit-691bd611ed4bce53cb815279', 'C-11-08', '2026-11-01', 8000),
  ('9090700b-4eb8-4bb9-bab0-5a2a25405199', 'hp-unit-6a45ef174367b003d9034e10', 'C-12-10 (A)', '2026-11-01', 8000),
  ('4a415c12-0e61-49be-a6a2-45e56f882401', 'hp-unit-691aaa8be8e36203e735e497', 'C-13-13A', '2026-11-01', 8000),
  ('00b4957b-90fc-41e8-80da-8e82af7dc184', 'hp-unit-6a4b30d5e5ebf503c92f2933', 'C-13A-05', '2026-11-01', 8000),
  ('7ce728ed-3569-47dc-9f25-cdfbfcf6e086', 'hp-unit-6a54ccc9ee01c103b936f5a3', 'C-16-09', '2026-11-01', 8000),
  ('2d07e944-9b74-4ee6-8102-47f9c2e3eb44', 'hp-unit-691bd6c7d1277103a209d6fc', 'C-20-08', '2026-11-01', 8000),
  ('30b89e9e-237a-49ab-b3ce-3a6b09c0af70', 'hp-unit-6a4609ee925b5203c1a0da14', 'C-27-01', '2026-11-01', 8000),
  ('2519a589-bf72-4726-b0af-9762b05a0b81', 'hp-unit-6a4b2f1365f71003c10d920e', 'C-30-10 (A)', '2026-11-01', 8000),
  ('4ea21ef6-d015-4742-ad3a-db800a417566', 'hp-unit-69169d777c356d040227fc69', 'C-35-03', '2026-11-01', 8000),
  ('d215bf4d-66c4-45d7-a8a9-42e9812357bd', 'hp-unit-691aaa0f7c036403933cafaf', 'C-37-13A', '2026-11-01', 8000),
  ('afe2aa6b-472f-4cd4-b886-22b2555b1d45', 'hp-unit-6a2003e8b35a630d3550a7b8', 'D-19-06', '2026-11-01', 10000),
  ('7b3df34c-e549-41c4-aa98-41e40da64249', 'hp-unit-6a8294de4030a6043c078132', 'D-33-12', '2026-11-01', 10000),
  ('b5ef0c9c-27d2-4460-81a1-c4be862bd20f', 'hp-unit-6a38f999f8a16f03bfffaed3', 'D-42-02', '2026-11-01', 10000),
  ('a568eef5-8fe5-4ea7-ba60-f62dff51901a', 'hp-unit-6a3b8481784bb603dbe9494e', 'D-45-01', '2026-11-01', 10000),
  ('617befe4-ef92-4da8-8104-b01e40ad63a0', 'hp-unit-6a3b84b782213203fd1eb6fb', 'D-45-12', '2026-11-01', 11000),
  ('73681dbb-0def-4dc9-b3b6-58afe3decb69', 'hp-unit-6a19805605c61517451b6f32', 'D-47-13', '2026-11-01', 10000),
  ('7930baa5-4df6-41a6-be0d-f0766f662e21', 'hp-unit-6a8801195a9f92b926c89439', 'D-48-09', '2026-11-01', 11000),
  ('690cbe2f-546c-4518-b52b-38b0b96a9abd', 'hp-unit-6ab2459a906508046e609e84', 'S-22-04', '2026-11-01', 6500),
  ('3449f0ac-9759-41a5-8516-963ec5564299', 'hp-unit-6ab2515f906508046e6dabfe', 'S-30-12', '2026-11-01', 6500),
  ('e212d01f-eb20-4349-8bde-2487a178dc51', 'hp-unit-691bdb2049108e03a4e4e725', '08-07', '2026-11-02', 8000),
  ('347e21a7-08d7-41a5-a607-14af23dd16d4', 'hp-unit-692e959b437dec03d5695ec3', '1-45-10', '2026-11-02', 8000),
  ('d09063b6-d2cf-4bb3-aa09-2d91b5dc3f3d', 'hp-unit-6a88002efd3dc00455937378', 'A-12-06', '2026-11-02', 11000),
  ('a05bc46b-4db0-4a1b-a698-bbca0cc7b8ba', 'hp-unit-6a0c1db78991e103b804dd9b', 'A-18-11', '2026-11-02', 10000),
  ('537bbf9b-0134-49dd-85e2-a7e364454a6c', 'hp-unit-6a45f06a778db293728c9f10', 'A-25-13', '2026-11-02', 10000),
  ('16834069-bdec-44f6-9c39-89113cdf0476', 'hp-unit-69169e247c356d040228cb1d', 'A-32-02', '2026-11-02', 8000),
  ('f1e59a43-b8b5-459f-a1c4-607cf6b591cf', 'hp-unit-691b0bd4fd73f903b5fa04f1', 'A-58-08', '2026-11-02', 8000),
  ('452b690c-b8c0-4cbf-97a0-d5c73a486e7d', 'hp-unit-699ecca059bcec03f17bfd12', 'B-04-11', '2026-11-02', 8500),
  ('838ac248-7b56-4125-8567-5505a38bb030', 'hp-unit-69169ed0ae109b29b2bb83c2', 'B-22-03A', '2026-11-02', 8000),
  ('e95eee80-0013-4c8b-b5e0-b1787e201fc3', 'hp-unit-6a45f0d6925b5203c183a766', 'B-31-11', '2026-11-02', 8000),
  ('3e0dfe04-6caf-4b92-9e91-e52344700b4b', 'hp-unit-6a2fb568da7e9f03b7ec5cfe', 'B-31-15', '2026-11-02', 8000),
  ('3f5176c2-628e-4c6b-b6b9-27487e989418', 'hp-unit-691af687fd73f903b5eacb73', 'B1-18-11', '2026-11-02', 8000),
  ('4aa6b8a6-b0a6-4802-a0e0-484d1aab02cd', 'hp-unit-691bd611ed4bce53cb815279', 'C-11-08', '2026-11-02', 8000),
  ('51c9b48b-1d57-4b99-9859-45a5d1b2f49d', 'hp-unit-6a45ef7f1bb763041083b771', 'C-12-10 (B)', '2026-11-02', 8000),
  ('c0774854-95bd-4d81-9ebb-f00ba6bc465b', 'hp-unit-6a460a9174e1b303b9bb410d', 'C-15-13A', '2026-11-02', 8000),
  ('6488ddd4-812e-494c-b4a3-46d50ed87938', 'hp-unit-6a45f00c925b5203c1829f1b', 'C-25-12', '2026-11-02', 6500),
  ('f54b8b54-332c-428a-ae12-7728970833e8', 'hp-unit-6a460a229bc91d040632c6f2', 'C-27-05', '2026-11-02', 8000),
  ('f7d175ee-b80d-4d1f-8b1b-333bf205f362', 'hp-unit-6a4b305ee5ebf503c92e9a81', 'C-30-10 (B)', '2026-11-02', 8000),
  ('637a0245-b1d0-4d32-9212-a14598105da0', 'hp-unit-6a573ef710030903c4451111', 'C-31-03A', '2026-11-02', 8000),
  ('ae0d7ed2-4105-41ec-be50-5f0c95ce7e3e', 'hp-unit-6a7d2d64027cceffd5aa445b', 'D-15-05', '2026-11-02', 11000),
  ('3cc1b72b-63d3-45d6-b87f-072d0b9a8b62', 'hp-unit-6aa0dc3861a37f04538d29df', 'D-26-13', '2026-11-02', 10000),
  ('c575816e-9e71-4875-b80a-96eb616f14f8', 'hp-unit-6a7d40e0fad9ab03fa41b938', 'D-35-03', '2026-11-02', 10000),
  ('33d94e98-e6ce-43d3-b11f-90956da087f1', 'hp-unit-6a880150fd3dc0045594a4fb', 'D-40-06', '2026-11-02', 10000),
  ('00a47180-9e90-41af-b86d-3c8ec93a94dd', 'hp-unit-6a3b84f1a0ebd403ef749d01', 'D-46-08', '2026-11-02', 11000),
  ('dbd01367-3cf1-4eed-8f7c-407425728994', 'hp-unit-691aac0b7c036403933e82ee', 'MK2-27-16', '2026-11-02', 13500);

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from cl_0428 f join tasks t on t.id = f.task_id;
  if found_n = 0 then
    raise notice '0428: none of these cleaning jobs is here (an empty database): nothing to do';
    return;
  end if;
  if (select count(*) from cl_0428) <> 66 or (select sum(amount_sen) from cl_0428) <> 571500
     or (select sum(amount_sen) from cl_0428 where day = '2026-11-01') <> 348000 then
    raise exception '0428: the list is not the 66 cleaning jobs of RM 5,715.00';
  end if;

  -- Each job as checked on 3 Dec 2026: a finished basic clean of its unit, on its day, at its price.
  select string_agg(f.unit_code || ' ' || f.day, ', ') into bad
    from cl_0428 f left join tasks t on t.id = f.task_id left join units u on u.id = t.unit_id
   where t.id is null or t.state <> 'resolved' or t.kind <> 'turnover' or t.unit_id is distinct from f.unit_id
      or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code
      or t.amount is distinct from f.amount_sen
      or to_char((coalesce(t.scheduled_for, t.due_at, t.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') <> f.day;
  if bad is not null then raise exception '0428: cleaning job not as checked on 3 Dec 2026: %', bad; end if;

  -- Not charged: no charge on the job, none of ours already there, no other cleaning charge on the unit that day.
  select string_agg(f.unit_code || ' ' || f.day, ', ') into bad from cl_0428 f join expenses e on e.task_id = f.task_id;
  if bad is not null then raise exception '0428: already charged: %', bad; end if;
  select string_agg(e.id, ', ') into bad from expenses e where e.id like 'clean-0428-%';
  if bad is not null then raise exception '0428: already there: %', bad; end if;
  select string_agg(f.unit_code || ' ' || f.day, ', ') into bad
    from cl_0428 f join expenses e on e.unit_id = f.unit_id and e.category = 'cleaning' and e.incurred_on = f.day;
  if bad is not null then raise exception '0428: the unit already has a cleaning charge that day: %', bad; end if;

  -- November still open: no lock of any stage for the unit, no final statement for its owner.
  select string_agg(distinct f.unit_code, ', ') into bad
    from cl_0428 f join owner_report_locks l on l.unit_id = f.unit_id and l.month = '2026-11';
  if bad is not null then raise exception '0428: November is locked for %', bad; end if;
  select string_agg(distinct f.unit_code, ', ') into bad
    from cl_0428 f join units u on u.id = f.unit_id
    join owner_statements s on s.owner_id = u.owner_id and s.period_start = '2026-11-01' and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0428: November is final for the owner of %', bad; end if;

  insert into expenses (id, unit_id, task_id, category, description, amount, currency, incurred_on, deduct_month, rolled,
                        record_only, charge_to, owner_paid, reference, created_at)
  select 'clean-0428-' || f.task_id, f.unit_id, f.task_id, 'cleaning', 'Basic clean', f.amount_sen, 'MYR', f.day, '2026-11', false,
         false, 'owner', false, null, stamp
    from cl_0428 f;

  -- After: each job carries one owner charge at its price, deducted in November, not rolled.
  select string_agg(f.unit_code || ' ' || f.day, ', ') into bad
    from cl_0428 f
   where (select count(*) from expenses e where e.task_id = f.task_id) <> 1
      or not exists (select 1 from expenses e where e.id = 'clean-0428-' || f.task_id and e.amount = f.amount_sen and e.charge_to = 'owner'
                       and not e.record_only and e.deduct_month = '2026-11' and not e.rolled);
  if bad is not null then raise exception '0428: not charged as planned: %', bad; end if;
end $$;
