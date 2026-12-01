-- APPLIED to production on 1 Dec 2026 as migration 0411 (migrate-production.yml, --only=0411). Kept here, not in
-- migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. Checked after: the 19
-- adjustments are dated 1 Nov 2026, still open and on no statement (net RM 499.49), each with its bill deducted in
-- November; none is dated in October any more.

-- 0411_o2_scanned_water_to_november: one-off data fix, chew 1 Dec 2026 ("O2， 跟多是根据几时记录就扣在当月的report";
-- reports/owner-report-oct26-o2-check.xlsx, part B).
-- 19 owner adjustments (O2) that Scan bills made between 16 and 25 Nov 2026 with October water bills: 14 give back a
-- bill the owner paid the provider for, 5 charge the owner the days before the contract began. They are dated 1 Oct
-- 2026, the month their bills were deducted when scanned. 0408 moved those bills to November (the owner workbook paid
-- October without them) and left their O2 in October, apart from the bill. An O2 goes on the report of the month it is
-- recorded in, and a scanned bill's O2 is dated in its bill's deduction month (functions/_lib/utilityScan.ts, o2Date):
-- each is dated 1 Nov 2026, the month it was recorded in and its bill's deduction month, and goes on November with its
-- bill. Net RM 499.49 to the owners (RM 559.18 given back, RM 59.69 charged).
-- Every row is checked first as it was on 1 Dec 2026 (open, on no statement, dated 1 Oct 2026, made in November, its
-- unit, amount and bill, the bill deducted in November; no O2 lock keeps it or covers its unit in October or November),
-- and one that changed stops it all. On an empty database nothing changes.
-- REVERSAL: update owner_adjustments set occurred_on = '2026-10-01' where id in (the ids below)
-- (generate the November statements again after).
set local search_path = pos;
set local lock_timeout = '5s';

create temp table o2_0411 (id text, unit_code text, amount_sen integer, expense_id text) on commit drop;
insert into o2_0411 values
  ('5b291690-9956-433b-8732-1d5057257761', 'A-13A-03', 3064, '33248f93-4c6b-4c0c-ab99-7370e5146b6d'),
  ('4f40618f-be60-4e2d-ba2e-f8170047c4c8', 'A-30-07', 8809, '1f2c2fec-2ade-493b-8898-69b0ce742a9c'),
  ('7ba12436-d0de-4c66-8c5b-6a6ef28ccae6', 'A-46-07', 4213, 'b16855a1-a34d-44c9-87fc-c44e733084cd'),
  ('8f37e6bb-70b2-409f-8f66-71855f309aa2', 'B-04-11', 1532, '23f5dc1c-360c-45c8-9ce7-cdc3b25e5025'),
  ('8ff5af79-49e7-48ed-b1e8-77a61ce82795', 'B-19-08', -503, '5551dd30-5be6-4155-ac1f-1ec5ba899c35'),
  ('beff2dec-f99a-4b4c-ac7a-ad18b6d984d2', 'B-31-15', 2298, 'ddce4428-073d-42e9-8ee9-29365683e008'),
  ('7517ea82-0ef0-482c-a4a2-80efb63e8eb0', 'B-56-05', 3830, '5e312d5c-093e-47e3-a021-c971a8e321f3'),
  ('3b44e1fb-c99c-403d-a421-8307b696baea', 'C-13-16', 2298, 'cfa7315f-a70d-4993-a0e2-05449401f615'),
  ('6d488b6a-3067-467b-b064-92d6af77cc80', 'C-31-03A', 3830, '0812f3d3-bc21-4210-a273-b11ff4d9eed4'),
  ('8190411f-3342-4d4b-99ae-012f1dd2b0ae', 'C-43-16', 2298, 'fd6536b6-36cc-4461-b67c-af0ae34acbe8'),
  ('bf56197b-b131-43c9-a735-b1f4a150c863', 'D-15-05', 2298, 'd6774f48-a992-4a8f-aeb9-67e49014a640'),
  ('fb3f70c5-0bcd-4c95-91c5-ecb8cd99dcc9', 'D-21-05', 9192, 'fb53cd1c-e888-4963-bd66-ea880ed5d21b'),
  ('224cf386-0a08-4eea-9289-e4f949495507', 'D-23A-03A', -124, 'ff35bafe-2aa1-427a-8dc9-7c4a37e6facd'),
  ('31a39f7e-33b6-4ca3-86b9-f62cbbf10c14', 'D-25-11', 6894, 'fefd2ade-8f11-4acc-ae25-f0f07602cd4a'),
  ('f5c68a8c-98b0-4954-b592-e85747892012', 'D-35-03', 3447, 'ab09d9a2-ccb1-4d91-8d0e-a17e508a0f1e'),
  ('36f9fc59-e42d-41e8-b374-251ca1beaeed', 'D-49-03A', 1915, 'd4075496-b6c1-41e9-8ba0-6b91a1bfd932'),
  ('2818d740-1685-437c-b690-49deab9579b3', 'S-29-28', -1742, '7c1391e7-2232-43d1-9a72-fdd6e287559a'),
  ('eae6ea82-9c83-47f7-a107-a069c510fce2', 'S-30-12', -465, '9459e2f6-51da-48a4-824b-0ad800a501ef'),
  ('c56fe807-ce41-4193-8761-72d2a08bda6b', 'S-53-15', -3135, 'a7a9afcc-7dd6-4aac-86b0-cad73c44840f');

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from o2_0411 f join owner_adjustments a on a.id = f.id;
  if found_n = 0 then
    raise notice '0411: none of these owner adjustments is here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.id, ', ') into bad
    from o2_0411 f left join owner_adjustments a on a.id = f.id left join units u on u.id = a.unit_id
    left join expenses e on e.id = a.expense_id
   where a.id is null or u.unit_code is distinct from f.unit_code or a.amount <> f.amount_sen or a.occurred_on <> '2026-10-01'
      or a.state <> 'open' or a.statement_id is not null or a.created_at < '2026-11-01'
      or a.expense_id is distinct from f.expense_id or e.deduct_month is distinct from '2026-11';
  if bad is not null then raise exception '0411: not as checked on 1 Dec 2026: %', bad; end if;
  select string_agg(distinct f.unit_code, ', ') into bad
    from o2_0411 f join owner_adjustments a on a.id = f.id
    join owner_report_locks l on l.stage = 'o2'
     and ((l.unit_id = a.unit_id and l.month in ('2026-10', '2026-11'))
       or l.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', a.id)));
  if bad is not null then raise exception '0411: an O2 lock covers %', bad; end if;

  update owner_adjustments a set occurred_on = '2026-11-01', updated_at = stamp from o2_0411 f where a.id = f.id;

  select string_agg(f.id, ', ') into bad from o2_0411 f join owner_adjustments a on a.id = f.id
   where a.occurred_on <> '2026-11-01' or a.state <> 'open' or a.statement_id is not null;
  if bad is not null then raise exception '0411: not dated in November as meant: %', bad; end if;
end $$;
