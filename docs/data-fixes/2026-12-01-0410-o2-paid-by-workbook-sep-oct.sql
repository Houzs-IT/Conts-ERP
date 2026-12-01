-- APPLIED to production on 1 Dec 2026 as migration 0410 (migrate-production.yml, --only=0410). Kept here, not in
-- migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. Checked after: the 17 September
-- adjustments (net RM -8,636.38) are settled on their owners' September workbook statements, the 44 October ones (net
-- RM -8,628.13) are settled with no statement, and none is on a November draft any more.

-- 0410_o2_paid_by_workbook_sep_oct: one-off data fix, chew 1 Dec 2026 ("可以"; reports/owner-report-oct26-o2-check.xlsx, part A).
-- 61 owner adjustments (O2) copied from the owner workbook's 杂费扣款 sheet on 10 Nov 2026, dated September (17) and
-- October (44), were still open and sat on the November draft statements. The workbook's September and October
-- payouts already took each of them (a month's payout takes the lines dated in it: October's O2 column equals them for
-- every unit), so November would have charged them again (net RM -17,264.51). Each is settled as paid in the workbook
-- payout of its month: a September one on that month's workbook statement, an October one (paid from the workbook on
-- 9 Nov 2026) on none. Their month's dated figures keep them; no statement takes them again.
-- Every row is checked first as it was on 1 Dec 2026 (open, manual, its amount, date and unit), and one that changed
-- stops it all. On an empty database nothing changes.
-- REVERSAL: update owner_adjustments set state = 'open', statement_id = null, settled_note = null where id in (the ids below)
-- (generate the November statements again after).
set local search_path = pos;
set local lock_timeout = '5s';

create temp table o2_0410 (id text, unit_code text, amount_sen integer, occurred_on text) on commit drop;
insert into o2_0410 values
  ('ce6028ba-cba5-4024-b4c8-5cf337c941e8', 'A-13A-03', 3064, '2026-10-26'),
  ('478f940c-e4c1-45ad-8ad1-341dabf6814f', 'A-35-03A', -42394, '2026-10-01'),
  ('ed40d81d-ef71-47c5-8e76-2316fcd143dc', 'A-40-05', -11000, '2026-09-07'),
  ('2c450428-9dbb-4c6c-a34c-0f3dd01a6978', 'A-40-05', -42884, '2026-10-16'),
  ('74b8eaa6-e03a-44bb-a32c-89f6951ad5e0', 'B-04-11', 4213, '2026-10-12'),
  ('85d3b388-43d8-469c-8952-2a88435b0dcf', 'B-13-11', 9330, '2026-09-30'),
  ('5b540480-00ac-459e-8142-e131bf9d438c', 'B-13-11', 2298, '2026-10-01'),
  ('3a4f9d63-759b-430d-b026-d1cc99205c1b', 'B-13-11', 63450, '2026-10-12'),
  ('fdaca6a5-23c4-48ab-81ae-1628502637d7', 'B-13-11', 9330, '2026-10-27'),
  ('4008e9e5-cb5f-48ad-b54c-e6fb32385f9e', 'B-16-05 (A)', -15435, '2026-10-16'),
  ('8f0e018b-67c5-4681-8e0d-b4725cd53f7c', 'B-16-05 (A)', -56720, '2026-10-16'),
  ('6e3d04e4-07ba-47fa-8609-0dd98693b63a', 'B-17-03A', -40000, '2026-09-30'),
  ('3800affd-eb48-491f-9e51-c69b25af3312', 'B-17-05 (A)', -56720, '2026-10-16'),
  ('5461cdca-ed64-4f04-b669-644c8d4a2129', 'B-17-05 (A)', -15435, '2026-10-16'),
  ('219956d9-0913-4e59-818b-562963c4a025', 'B-18-08', -100000, '2026-09-30'),
  ('95c722ad-c41b-4f95-84cc-11898253d253', 'B-18-08', -100000, '2026-10-30'),
  ('9ab19375-c377-4669-86eb-22bad9d5d4f5', 'B-31-15', 1915, '2026-09-17'),
  ('fe78aa4c-a634-49f1-bfdc-53e3b480a2a2', 'B-31-15', 5000, '2026-10-12'),
  ('e554ca13-3562-4f83-99df-6ae90bdb449c', 'B-31-15', 3064, '2026-10-14'),
  ('76714f0c-453a-4bc1-8a60-635d05962d51', 'B-56-05', 5362, '2026-10-01'),
  ('551a1f8d-d0f9-4816-8d0a-cf095dc70f39', 'B-61-06 (A)', -47385, '2026-09-30'),
  ('f9bd4d94-c23b-48e6-8760-0fb39d6eda4d', 'B-61-06 (A)', -15795, '2026-10-30'),
  ('2ae88c27-5d95-4013-ba6a-40287ea3c6a3', 'B1-18-13', -8000, '2026-09-28'),
  ('1decb6ce-0ac9-4032-9325-3a58c768db03', 'C-10-13', -100000, '2026-09-30'),
  ('1c236653-2eea-488f-90f9-e6e87c3e5a9c', 'C-10-13', -100000, '2026-10-16'),
  ('f063f525-7c61-4360-929b-9e3422adf0f4', 'C-11-08', 45000, '2026-09-21'),
  ('be7d61bc-b047-4b73-b079-acb27caaf63c', 'C-12-10 (A)', -200000, '2026-09-30'),
  ('13b937ec-5612-4bc7-95ce-2928dd3aeac0', 'C-12-10 (A)', -200000, '2026-10-16'),
  ('069fc3df-21c0-4271-9e4a-6ecf2a3adf25', 'C-15-13', -5000, '2026-09-08'),
  ('a6216667-6715-40d2-8ae2-42ae76f833f9', 'C-15-13', -27704, '2026-09-08'),
  ('2f72e0c4-cdce-474c-8e89-bb4f37fdf124', 'C-15-13', -1200, '2026-09-15'),
  ('7a940d57-c8cf-4021-af4b-1481994a6516', 'C-15-13', -27704, '2026-10-16'),
  ('a4644c09-d48c-4f42-b51b-fd98110cfce8', 'C-15-13A', 43895, '2026-10-12'),
  ('354a963d-a64f-477b-b470-a43e64e386be', 'C-30-10 (A)', 4979, '2026-10-15'),
  ('104b5062-b79b-44ac-a431-b4038dae1159', 'C-37-13A', -40194, '2026-10-01'),
  ('e2154c65-d1ee-4cca-b414-78565a462eb7', 'C-37-13A', -8000, '2026-10-11'),
  ('f6eb2d6a-313b-4190-8618-775226a2afbb', 'C-37-13A', -4000, '2026-10-28'),
  ('4ee84c9c-4bec-4b8e-b201-b4b4e937f6ed', 'D-15-05', 3447, '2026-10-15'),
  ('78c3e1a4-5629-4c70-b1d1-58279d85d5e7', 'D-18-03', 5616, '2026-10-01'),
  ('929dece9-d378-45a8-a7a8-b358d29e5fa8', 'D-18-03', 72750, '2026-10-12'),
  ('bbaef7b6-f112-42cd-a698-40306293a178', 'D-21-05', 3830, '2026-10-15'),
  ('c059bd5d-c8b5-4b29-9460-4e7774be4d3f', 'D-23A-03A', -15498, '2026-10-12'),
  ('3dcec357-3b39-4cf2-a50d-f9f6a1c6f6b5', 'D-23A-03A', -1532, '2026-10-15'),
  ('01deb789-0107-48b4-afb8-5aab2f6e7bbe', 'D-26-13', -220000, '2026-09-30'),
  ('31eaa230-fdb3-4f5c-ad5e-be79940d8a81', 'D-26-13', -220000, '2026-10-31'),
  ('aa341c4d-b929-450e-bb20-8a5116d262bd', 'D-33-12', 29735, '2026-09-30'),
  ('e48be3c9-542c-4c0a-b5b9-05953c94c2eb', 'D-35-03', 4979, '2026-10-15'),
  ('9075faeb-1474-4f47-86aa-c6c802708b0a', 'D-38-07', -32637, '2026-10-16'),
  ('5c110d9e-1d36-438b-9de0-db4f2ef8ade2', 'D-40-06', -4686, '2026-10-12'),
  ('bda2f5d4-3a22-475a-a510-862effd3d45f', 'D-40-06', -560, '2026-10-19'),
  ('0222e044-87df-4e82-9fb7-e755b5918980', 'D-42-02', -17795, '2026-10-05'),
  ('b150e9b3-48fa-49c2-a639-bad6fcb20c3e', 'D-47-11', -32637, '2026-10-16'),
  ('47b6e818-1683-4874-ab64-928bb270efa2', 'D-47-13', -32637, '2026-10-16'),
  ('4ec3c78b-7759-455d-a68a-98b5ac5a540e', 'D-48-09', -20983, '2026-09-22'),
  ('2ce01cde-3376-48dc-bdfd-58c1da4bc276', 'D-48-09', -168346, '2026-09-30'),
  ('75669e09-fb87-4faf-bb4e-225216f55cff', 'D-49-03A', 2681, '2026-10-15'),
  ('7edd9171-0276-4c3a-a29e-14fef0cc9c75', 'S-22-04', -3600, '2026-10-27'),
  ('edb67a98-5ac6-4dcc-94c7-7c20d120b670', 'S-22-04', -3150, '2026-10-27'),
  ('39420650-9cd5-42ea-84d3-e9fdbf8cdbe5', 'S-22-04', -12355, '2026-10-27'),
  ('4eea87f7-5c18-48d8-ba57-dc751a7789a9', 'S-34-11', 1500, '2026-10-28'),
  ('4a681d4c-a63c-4b51-8c83-721e35790d33', 'S-34-11', 97, '2026-10-28');

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from o2_0410 f join owner_adjustments a on a.id = f.id;
  if found_n = 0 then
    raise notice '0410: none of these owner adjustments is here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.id, ', ') into bad
    from o2_0410 f left join owner_adjustments a on a.id = f.id left join units u on u.id = a.unit_id
   where a.id is null or u.unit_code <> f.unit_code or a.amount <> f.amount_sen or a.occurred_on <> f.occurred_on
      or a.state <> 'open' or a.source <> 'manual';
  if bad is not null then raise exception '0410: not as checked on 1 Dec 2026: %', bad; end if;

  update owner_adjustments a
     set state = 'settled',
         statement_id = (select s.id from owner_statements s where s.owner_id = a.owner_id and s.period_start = substr(a.occurred_on, 1, 7) || '-01'
                           and s.id like 'wb-stmt-%' and a.occurred_on < '2026-10-01'),
         settled_note = 'Included in the owner workbook payout for ' || substr(a.occurred_on, 1, 7)
                        || case when a.occurred_on >= '2026-10-01' then ' (paid from the workbook on 9 Nov 2026)' else '' end,
         updated_at = stamp
    from o2_0410 f where a.id = f.id;

  select string_agg(f.id, ', ') into bad from o2_0410 f join owner_adjustments a on a.id = f.id
   where a.state <> 'settled' or (f.occurred_on < '2026-10-01' and a.statement_id is null) or (f.occurred_on >= '2026-10-01' and a.statement_id is not null);
  if bad is not null then raise exception '0410: not settled as meant: %', bad; end if;
end $$;
