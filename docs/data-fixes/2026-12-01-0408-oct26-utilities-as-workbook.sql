-- APPLIED to production on 1 Dec 2026 as migration 0408 (migrate-production.yml, --only=0408). Kept here, not in
-- migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. October utilities were unlocked
-- for B-17-03A, C-37-13A, D-18-03, MK2-09-15 and MK2-27-16 just before it and locked again just after (nothing posted
-- to November). Checked after: October utilities match the owner workbook on 478 of 480 unit and category amounts (119
-- of 120 units; D-23A-03A water and electricity left for chew); 73 bills added (RM 9,294.43); 91 October bills sit in
-- November as late bills; MK2-09-15 and 08-07 Indah Water charge only the rest in November.

-- 0408_oct26_utilities_as_workbook: one-off data fix of the October 2026 utilities, chew 30 Nov 2026 (the October owner
-- report checked against chew's owner workbook, reports/owner-report-oct26-utilities-check.xlsx). October was paid from
-- the workbook on 9 Nov, so October's utilities become the workbook's ("主要就是确定不要double 扣到owner"):
--   A  move_nov     October bills scanned in November go on November's statement as late bills: the workbook charged a
--                   bill in the month it came in and was paid ("因为有时是比较迟拿到单").
--   B  move_sep     bills of the September workbook that sat in October go back to September, which charged them.
--   C  add          bills the workbook charged in October that were not here (October, RM 9,294.43 in all).
--   E  record_only  payment vouchers the workbook charged at another amount (two bills on one voucher, or the owner's part
--                   from the contract start) stay on file, not charged; the workbook's amount is added instead.
--      unrecord     A-58-08 Indah Water: the Jul-Dec bill paid on HPV-2610-237 in October, charged in October.
--      move_unit    HPV-2610-235 internet sat on Trofi 2 A-11-06 (out of the workbook since June): Trion A-11-06's.
--   Indah Water charged twice. MK2-09-15 and 08-07: the workbook charged Jul-Oct in October and November's bill covers
--   Jul-Nov, so November charges only the rest. A-11-01: one Jul-Dec bill scanned twice (PRQ-2611-394 in October,
--   PRQ-2611-375 in December), charged once, in December.
-- Left as they are, for chew to say: D-23A-03A water and electricity, B-32-02 December Indah Water, B-61-06 November
-- internet. Rows: add 75, move_nov 86, move_sep 9, move_unit 1, record_only 14, unrecord 1.
-- Every row is checked first as it was on 30 Nov 2026, and one that changed stops it all.
-- October utilities are unlocked first for B-17-03A, C-37-13A, D-18-03, MK2-09-15 and MK2-27-16 (a bill added to a
-- locked month rolls on, and that stops it all too) and locked again after. On an empty database nothing changes.
-- REVERSAL: delete the oct26-wb-% and nov26-indah-% rows; the moved rows back to deduct_month 2026-10 (rolled false); the
-- record-only rows back to record_only false, the note off their description; af91ab77 back to record only in 2026-07;
-- 951eed8a back on hp-unit-691bd8ba43707803ad05b034.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table oct26_util (op text, id text, unit_id text, unit_code text, category text, amount_sen integer, from_month text,
  to_month text, incurred_on text, period_from text, period_to text, note text) on commit drop;
insert into oct26_util values
  ('move_nov', 'cf2b3453-56f7-4865-8563-2b70667481f5', null, 'C-13-13A', 'water', 3600, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-13-13a-sewerage', 'hp-unit-691aaa8be8e36203e735e497', 'C-13-13A', 'sewerage', 20400, null, '2026-10', '2026-10-01', null, null, 'Indah Water (sewerage) bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-c-37-13a-sewerage', 'hp-unit-691aaa0f7c036403933cafaf', 'C-37-13A', 'sewerage', 23300, null, '2026-10', '2026-10-01', null, null, 'Indah Water (sewerage) bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-mk2-09-15-electricity', 'hp-unit-693a6c136bb7b003a32ebb7d', 'MK2-09-15', 'electricity', 38375, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-mk2-09-15-sewerage', 'hp-unit-693a6c136bb7b003a32ebb7d', 'MK2-09-15', 'sewerage', 10640, null, '2026-10', '2026-10-01', null, null, 'Indah Water (sewerage) bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-mk2-27-16-electricity', 'hp-unit-691aac0b7c036403933e82ee', 'MK2-27-16', 'electricity', 118280, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-mk2-30-05-electricity', 'hp-unit-6916c9dfae109b29b2ea3d82', 'MK2-30-05', 'electricity', 22445, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'cd53317b-f1b7-47d8-82db-ee156bb82063', null, 'S-22-04', 'water', 3600, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-s-22-04-water', 'hp-unit-6ab2459a906508046e609e84', 'S-22-04', 'water', 450, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_sep', 'wb-exp-astrum-s23a29-electricity-202609', null, 'S-23A-29', 'electricity', 17680, '2026-10', '2026-09', null, null, null, null),
  ('move_nov', '7c1391e7-2232-43d1-9a72-fdd6e287559a', null, 'S-29-28', 'water', 1858, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '9459e2f6-51da-48a4-824b-0ad800a501ef', null, 'S-30-12', 'water', 3135, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-s-53-15-electricity', 'wb-unit-astrum-s5315', 'S-53-15', 'electricity', 5765, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'a7a9afcc-7dd6-4aac-86b0-cad73c44840f', null, 'S-53-15', 'water', 465, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-s-53-15-water', 'wb-unit-astrum-s5315', 'S-53-15', 'water', 7200, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'b37f9e72-09c4-40fd-9b98-6a0a7de0e7a5', null, 'B-16-05 (A)', 'water', 5745, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-17-03a-water', 'hp-unit-691ae2acea2bca03be27b5e5', 'B-17-03A', 'water', 9190, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'de914d80-74d3-40bf-badb-27faf30eb7f2', null, 'B-17-05 (A)', 'water', 4980, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '128ae254-8549-4449-83fb-1e20606b4198', null, 'B-18-08', 'water', 5360, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-22-03a-internet', 'hp-unit-69169ed0ae109b29b2bb83c2', 'B-22-03A', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '59a990ef-e56d-43e1-8109-57518030394e', null, 'B-23A-06', 'water', 5745, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '019405fb-33e9-4752-a986-7ebbe839b237', null, 'B-26-03A', 'water', 4595, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '27332b46-85de-4f27-9f62-d14aa7f54c35', null, 'B-33-02', 'water', 2680, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '5a739952-b29a-4a08-b4cf-d43bf4711e2c', null, 'B-33-06', 'water', 5360, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-33-06-internet', 'hp-unit-691ae43e7c036403937d60c7', 'B-33-06', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet, Oct 2026: the rest of the owner workbook''s RM 188.70'),
  ('move_nov', 'bc4a999b-c0c2-4a46-b477-1ff3f36b0c6e', null, 'B-38-03A', 'water', 4595, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '90d4b216-1eed-402f-99f4-e4e30d89a2c3', null, 'B-50-03', 'water', 7275, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '23f5dc1c-360c-45c8-9ce7-cdc3b25e5025', null, 'B-04-11', 'water', 1532, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-04-11-water', 'hp-unit-699ecca059bcec03f17bfd12', 'B-04-11', 'water', 4213, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-b-04-11-internet', 'hp-unit-699ecca059bcec03f17bfd12', 'B-04-11', 'internet', 10495, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-a-05-18-internet', 'wb-unit-dorsertt-a0518', 'A-05-18', 'internet', 8655, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-d-18-03-electricity', 'hp-unit-691ae9267c0364039382b688', 'D-18-03', 'electricity', 72750, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-d-18-03-water', 'hp-unit-691ae9267c0364039382b688', 'D-18-03', 'water', 5616, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('record_only', '79c08782-02f7-481e-bcee-de1a6075eea6', null, 'B-11-08', 'water', 1000, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 6.50 for October 2026)'),
  ('move_nov', '3db012aa-eecc-4279-8851-aa7760f6a415', null, 'B1-18-11', 'water', 331, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '1f3d965b-0e17-408f-8288-7a30b20609e5', null, 'B1-18-13', 'water', 279, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b1-18-13-internet', 'hp-unit-691b0266ea2bca03be418684', 'B1-18-13', 'internet', 13145, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-a-32-09-1-electricity', 'wb-unit-regalia-a3209-1', 'A-32-09 (1)', 'electricity', 2505, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', '6a19e713-d5de-470a-9186-4152beadece6', null, 'A-32-09 (1)', 'water', 7200, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-a-33a-09-1-electricity', 'hp-unit-6a59d7a3bbfe5d03b81b50d3', 'A-33A-09 (1)', 'electricity', 53295, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', '436d8be4-9713-46b8-938f-c2ea82d4e21d', null, 'A-33A-09 (1)', 'water', 7200, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-13a-07-electricity', 'wb-unit-skyline-embassy-b13a07', 'B-13A-07', 'electricity', 5490, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-b-13a-07-water', 'wb-unit-skyline-embassy-b13a07', 'B-13A-07', 'water', 1735, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-b-19-08-electricity', 'wb-unit-skyline-embassy-b1908', 'B-19-08', 'electricity', 8635, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', '5551dd30-5be6-4155-ac1f-1ec5ba899c35', null, 'B-19-08', 'water', 147, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-19-08-water', 'wb-unit-skyline-embassy-b1908', 'B-19-08', 'water', 1735, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '6a13fbce-058d-4c3f-ad45-c40d874525fd', null, 'A-12-01', 'water', 1200, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-a-12-01-internet', 'wb-unit-skyline-a1201', 'A-12-01', 'internet', 10000, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '6d513080-2945-4830-8698-e3053cc91d87', null, 'A-12-06', 'water', 8809, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-a-12-06-water', 'hp-unit-6a88002efd3dc00455937378', 'A-12-06', 'water', 1200, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '33248f93-4c6b-4c0c-ab99-7370e5146b6d', null, 'A-13A-03', 'water', 3064, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '058b5432-993f-484b-868e-3cca50c76581', null, 'A-18-11', 'water', 11873, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-a-18-11-internet', 'hp-unit-6a0c1db78991e103b804dd9b', 'A-18-11', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '002eb722-7930-4db2-a25a-2c45b95355e6', null, 'A-25-13', 'water', 7660, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'eef6d918-1ce8-40b6-aae8-2daf1c1db2c3', null, 'A-26-03A', 'water', 5362, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '1f2c2fec-2ade-493b-8898-69b0ce742a9c', null, 'A-30-07', 'water', 8809, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '5a27e4a0-ce99-4e41-9fcf-fc258cb0dba5', null, 'A-39-01', 'water', 6128, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '82cd971a-7301-479a-ac6c-e54513c5b783', null, 'A-40-05', 'water', 5362, '2026-10', '2026-11', null, null, null, null),
  ('record_only', 'b47aec00-8dd9-48b2-88af-6c5acfd05a19', null, 'A-40-05', 'internet', 9434, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 47.80 for October 2026)'),
  ('add', 'oct26-wb-a-40-05-internet', 'hp-unit-6a2fb52529bac403bdf27578', 'A-40-05', 'internet', 4780, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '241adeb6-1f11-4a1c-ac5e-efc9aa0e3349', null, 'A-40-08', 'water', 5362, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '9d4b9030-7bcf-4403-97e6-249d9731916c', null, 'A-43-12', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('record_only', 'efd94a2e-5984-43b8-990d-6128cc8805fc', null, 'A-43-12', 'internet', 16480, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 94.35 for October 2026)'),
  ('add', 'oct26-wb-a-43-12-internet', 'hp-unit-6a0c1d74350995f752414e96', 'A-43-12', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'b16855a1-a34d-44c9-87fc-c44e733084cd', null, 'A-46-07', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'd9531f65-2a5f-43c2-9eba-f37c57643a61', null, 'A-47-12', 'water', 4979, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-a-47-12-internet', 'hp-unit-69e602e5d1f1ac31ef841ded', 'A-47-12', 'internet', 10494, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '171907f7-cd1a-47cb-8dc6-3b3535910890', null, 'B-19-12', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'cbb2b5be-3992-4b48-b610-242b35acb2eb', null, 'B-31-11', 'water', 3064, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'ddce4428-073d-42e9-8ee9-29365683e008', null, 'B-31-15', 'water', 2298, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-31-15-water', 'hp-unit-6a2fb568da7e9f03b7ec5cfe', 'B-31-15', 'water', 3064, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '65a70e82-3658-4261-b744-4e0cad56bc57', null, 'B-32-01', 'water', 3064, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-32-01-water', 'hp-unit-6a8800a1b0aa51048a09fefc', 'B-32-01', 'water', 3447, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'c6928f81-98ab-4f69-82d2-c647fc1d8401', null, 'C-10-13', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-10-13-internet', 'hp-unit-6a686a1561e7fb03c5ba6ec4', 'C-10-13', 'internet', 7210, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '2bde22e8-487a-47e4-b707-6e3d287e0723', null, 'C-11-09', 'water', 3447, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-11-09-water', 'hp-unit-6a4b309decc7f603ef709f51', 'C-11-09', 'water', 4213, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '0fee9ad8-dbe7-4245-b3bb-2eab5cecbb65', null, 'C-12-10 (A)', 'water', 5362, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-12-10-a-internet', 'hp-unit-6a45ef174367b003d9034e10', 'C-12-10 (A)', 'internet', 10494, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'cfa7315f-a70d-4993-a0e2-05449401f615', null, 'C-13-16', 'water', 2298, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-13-16-water', 'hp-unit-6a8fc2068f987b04912f740c', 'C-13-16', 'water', 2681, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '938582c2-e51a-4490-a388-2fa8cbb1a358', null, 'C-13A-05', 'water', 2681, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '6135039f-6067-42f8-b411-94116b1c3147', null, 'C-15-13', 'water', 5362, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-15-13-water', 'hp-unit-6a9fa9e54ef193039526ac75', 'C-15-13', 'water', 1200, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-c-15-13a-electricity', 'hp-unit-6a460a9174e1b303b9bb410d', 'C-15-13A', 'electricity', 37515, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'e0cac1d3-5d61-4da6-a5d4-07b6a30cf4aa', null, 'C-15-13A', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '2efdbd20-34fa-4400-83f0-8db9ff9387c2', null, 'C-16-09', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '134e84ce-a7e2-44c7-8291-d7b0d501dde4', null, 'C-16-13A', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'addb9fc2-f2ea-4a2f-83d1-993227c07729', null, 'C-25-12', 'water', 3064, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'b4a2bc84-0aed-4f29-9686-c5c395464434', null, 'C-27-01', 'water', 4979, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-27-01-water', 'hp-unit-6a4609ee925b5203c1a0da14', 'C-27-01', 'water', 3830, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '9da219db-be3c-403f-b4c1-f503c306483a', null, 'C-27-05', 'water', 6894, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-27-05-water', 'hp-unit-6a460a229bc91d040632c6f2', 'C-27-05', 'water', 5362, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '0812f3d3-bc21-4210-a273-b11ff4d9eed4', null, 'C-31-03A', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'fd6536b6-36cc-4461-b67c-af0ae34acbe8', null, 'C-43-16', 'water', 2298, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-c-43-16-water', 'hp-unit-6a686a4608c52503b93b6ba2', 'C-43-16', 'water', 1915, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'd6774f48-a992-4a8f-aeb9-67e49014a640', null, 'D-15-05', 'water', 2298, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-15-05-water', 'hp-unit-6a7d2d64027cceffd5aa445b', 'D-15-05', 'water', 3447, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('record_only', '591e20c2-db90-4217-b164-5e90407c7b1c', null, 'D-15-05', 'internet', 1000, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 3.05 for October 2026)'),
  ('add', 'oct26-wb-d-15-05-internet', 'hp-unit-6a7d2d64027cceffd5aa445b', 'D-15-05', 'internet', 305, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '6178b4b9-d332-477d-be29-7571a5c48475', null, 'D-19-06', 'water', 8809, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'fb53cd1c-e888-4963-bd66-ea880ed5d21b', null, 'D-21-05', 'water', 9192, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-21-05-water', 'hp-unit-6a6869e040807203b5e8d24e', 'D-21-05', 'water', 3830, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'fefd2ade-8f11-4acc-ae25-f0f07602cd4a', null, 'D-25-11', 'water', 6894, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '960e88b0-c6b0-44fc-9660-74d6b48e1683', null, 'D-25-13', 'water', 5745, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '5183cdc9-e30b-40ba-8334-1e07a3144602', null, 'D-26-13', 'water', 6894, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'f6bd44c1-78c8-4d0f-9d4c-0545d786b58a', null, 'D-33-12', 'water', 4213, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-33-12-water', 'hp-unit-6a8294de4030a6043c078132', 'D-33-12', 'water', 3830, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'ab09d9a2-ccb1-4d91-8d0e-a17e508a0f1e', null, 'D-35-03', 'water', 3447, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-35-03-water', 'hp-unit-6a7d40e0fad9ab03fa41b938', 'D-35-03', 'water', 4979, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-d-38-07-electricity', 'hp-unit-6a197fc405c61517451a7ddd', 'D-38-07', 'electricity', 8900, null, '2026-10', '2026-10-01', null, null, 'Electricity, Oct 2026: the rest of the owner workbook''s RM 693.40'),
  ('move_nov', '38166c69-eff5-4f4f-b159-7e3dd3fdb71f', null, 'D-38-07', 'water', 4596, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-38-07-internet', 'hp-unit-6a197fc405c61517451a7ddd', 'D-38-07', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet, Oct 2026: the rest of the owner workbook''s RM 182.20'),
  ('record_only', '9c61f37e-3382-4811-bea2-c648ef2e1448', null, 'D-40-06', 'electricity', 15620, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 109.34 for October 2026)'),
  ('add', 'oct26-wb-d-40-06-electricity', 'hp-unit-6a880150fd3dc0045594a4fb', 'D-40-06', 'electricity', 10934, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'e7bc5c46-7281-4149-afd7-7a1e7e75176c', null, 'D-40-06', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('record_only', '04e24b1e-130e-4527-9efa-0afa1688558f', null, 'D-40-06', 'water', 1200, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 6.40 for October 2026)'),
  ('add', 'oct26-wb-d-40-06-water', 'hp-unit-6a880150fd3dc0045594a4fb', 'D-40-06', 'water', 640, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'bab72982-994a-405f-bc74-70cc25d55641', null, 'D-42-02', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-42-02-internet', 'hp-unit-6a38f999f8a16f03bfffaed3', 'D-42-02', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '1a32a3e8-8939-4823-98b3-48c4ff27ad81', null, 'D-45-01', 'water', 4596, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '7859acbb-97c8-4780-ab5a-5627d1c28e21', null, 'D-45-12', 'water', 4979, '2026-10', '2026-11', null, null, null, null),
  ('record_only', 'b984b9b3-9848-4911-95e3-1b9fa5cd5705', null, 'D-45-12', 'internet', 9434, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 63.55 for October 2026)'),
  ('add', 'oct26-wb-d-45-12-internet', 'hp-unit-6a3b84b782213203fd1eb6fb', 'D-45-12', 'internet', 6355, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'c8800d03-b408-4578-b886-2189d8a5f1bf', null, 'D-46-08', 'water', 7277, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'b47a3eb5-0ad5-4dc6-93af-dd9595c40b83', null, 'D-47-11', 'water', 4596, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '8059eab3-1826-4740-8b89-5acc09273774', null, 'D-47-13', 'water', 5745, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'b86cf38d-1054-484b-b4f9-9fb4c4fc14a0', null, 'D-48-09', 'water', 7277, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-48-09-water', 'hp-unit-6a8801195a9f92b926c89439', 'D-48-09', 'water', 8043, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'd4075496-b6c1-41e9-8ba0-6b91a1bfd932', null, 'D-49-03A', 'water', 1915, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-d-49-03a-water', 'hp-unit-6a3b8523e9569d03ef07141f', 'D-49-03A', 'water', 2681, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('move_nov', '3bf6a32e-006d-4139-9231-4a1faa2b4c75', null, '213', 'water', 21980, '2026-10', '2026-11', null, null, null, null),
  ('record_only', '3f5a8fcb-c6a5-41c6-91ea-8e070360d6f9', null, '1-45-10', 'water', 1000, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 6.50 for October 2026)'),
  ('move_sep', 'wb-exp-sunway-a2508-electricity-202609', null, 'A-25-08', 'electricity', 13225, '2026-10', '2026-09', null, null, null, null),
  ('add', 'oct26-wb-a-25-08-electricity', 'wb-unit-sunway-a2508', 'A-25-08', 'electricity', 22090, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_sep', 'wb-exp-sunway-a2508-internet-202609', null, 'A-25-08', 'internet', 10495, '2026-10', '2026-09', null, null, null, null),
  ('move_nov', '878b3f1e-0802-4e27-8801-88267abe18e1', null, 'B-48-03', 'electricity', 2000, '2026-10', '2026-11', null, null, null, null),
  ('move_sep', 'wb-exp-sv2-tower-c-d-c1009-electricity-202609', null, 'C-10-09', 'electricity', 39405, '2026-10', '2026-09', null, null, null, null),
  ('move_sep', 'wb-exp-sv2-tower-c-d-c1009-internet-202609', null, 'C-10-09', 'internet', 9435, '2026-10', '2026-09', null, null, null, null),
  ('move_sep', 'wb-exp-the-atrium-1103-electricity-202609', null, '11-03 (A)', 'electricity', 6140, '2026-10', '2026-09', null, null, null, null),
  ('add', 'oct26-wb-11-03-a-electricity', 'hp-unit-691b0ac9fd73f903b5f93d06', '11-03 (A)', 'electricity', 10435, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', '06c1b1f8-060b-4e55-b3eb-83ca0af60b2a', null, '11-03 (A)', 'water', 1200, '2026-10', '2026-11', null, null, null, null),
  ('move_sep', 'wb-exp-the-atrium-1103-water-202609', null, '11-03 (A)', 'water', 1532, '2026-10', '2026-09', null, null, null, null),
  ('move_sep', 'wb-exp-the-atrium-1103-internet-202609', null, '11-03 (A)', 'internet', 18070, '2026-10', '2026-09', null, null, null, null),
  ('add', 'oct26-wb-11-03-a-internet', 'hp-unit-691b0ac9fd73f903b5f93d06', '11-03 (A)', 'internet', 18870, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-13-03-electricity', 'hp-unit-691b0b03fd73f903b5f96f8f', '13-03', 'electricity', 6265, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', '82aa4ef0-82cf-4ae9-aee3-10cdac41efd4', null, '13-03', 'water', 1200, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-13-03-internet', 'hp-unit-691b0b03fd73f903b5f96f8f', '13-03', 'internet', 10495, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '59319f8e-fddc-449a-b3be-90775c342b4e', null, 'A-11-01', 'water', 2681, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-trion-a-11-06-internet', 'hp-unit-691b0b4dea2bca03be4796bb', 'A-11-06', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet, Oct 2026: the rest of the owner workbook''s RM 188.70'),
  ('add', 'oct26-wb-a-32-02-internet', 'hp-unit-69169e247c356d040228cb1d', 'A-32-02', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '2f7e7103-5b98-47a7-95f4-0e750b4bb228', null, 'A-35-03A', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-a-58-08-internet', 'hp-unit-691b0bd4fd73f903b5fa04f1', 'A-58-08', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-b-13-11-electricity', 'hp-unit-691b0c19453057039266ac8e', 'B-13-11', 'electricity', 63450, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-b-13-11-water', 'hp-unit-691b0c19453057039266ac8e', 'B-13-11', 'water', 2298, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-b-13-11-internet', 'hp-unit-691b0c19453057039266ac8e', 'B-13-11', 'internet', 9330, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '7d2af4c5-f894-42a2-880e-df0a96415293', null, 'B-31-02', 'water', 4979, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', 'e5d8e4bd-2a27-4f23-84a0-ab192f5947f4', null, 'B-32-02', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('record_only', '9a522a4a-e5f8-413e-bb5d-3d9ecaa2f63f', null, 'B-32-02', 'internet', 24170, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 147.35 for October 2026)'),
  ('add', 'oct26-wb-b-32-02-internet', 'hp-unit-691bd24ed1277103a2064f63', 'B-32-02', 'internet', 14735, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_sep', 'wb-exp-trion-b3602-electricity-202609', null, 'B-36-02', 'electricity', 51900, '2026-10', '2026-09', null, null, null, null),
  ('move_nov', '6e7d2727-7433-407e-ae8b-046ec163170a', null, 'B-52-05', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '5e312d5c-093e-47e3-a021-c971a8e321f3', null, 'B-56-05', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-56-05-water', 'hp-unit-691bd550e2a5ef03db402275', 'B-56-05', 'water', 5362, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('add', 'oct26-wb-b-56-05-internet', 'hp-unit-691bd550e2a5ef03db402275', 'B-56-05', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'ed36d1d3-d539-4bb9-a91b-cdee3a167a99', null, 'B-56-06 (A)', 'water', 7277, '2026-10', '2026-11', null, null, null, null),
  ('record_only', '4465a27e-cfe0-4f9d-88e4-5667e6da8f2d', null, 'B-56-06 (A)', 'internet', 18870, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 94.35 for October 2026)'),
  ('add', 'oct26-wb-b-56-06-a-internet', 'hp-unit-691bd820e2a5ef03db423a8b', 'B-56-06 (A)', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '81863865-043c-4fb9-894b-eb4e8e4f0ad4', null, 'B-57-06', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-61-06-a-electricity', 'hp-unit-6944ff2094b58603dab44e73', 'B-61-06 (A)', 'electricity', 32060, null, '2026-10', '2026-10-01', null, null, 'Electricity bill, Oct 2026 (owner workbook)'),
  ('move_nov', 'c0c1c968-1def-49c8-8f37-83f5fb54e621', null, 'B-61-06 (A)', 'water', 9958, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-b-61-06-a-water', 'hp-unit-6944ff2094b58603dab44e73', 'B-61-06 (A)', 'water', 5745, null, '2026-10', '2026-10-01', null, null, 'Water bill, Oct 2026 (owner workbook)'),
  ('record_only', '85d18025-7e4b-4687-8e65-73898bcc4c8f', null, 'B-61-06 (A)', 'internet', 25230, '2026-10', '2026-10', null, null, null, ' (record only: the owner workbook charges RM 94.35 for October 2026)'),
  ('add', 'oct26-wb-b-61-06-a-internet', 'hp-unit-6944ff2094b58603dab44e73', 'B-61-06 (A)', 'internet', 9435, null, '2026-10', '2026-10-01', null, null, 'Internet bill, Oct 2026 (owner workbook)'),
  ('move_nov', '0aa58ff0-9f3f-480f-9e39-a81f803de4c0', null, 'B-64-10', 'water', 4979, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '8423fd2d-d80f-4a53-882f-0005b2b68737', null, 'C-35-07', 'water', 5745, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '5c0398ad-2759-47cc-9fc6-6f9a310398da', null, '15-3A', 'water', 5745, '2026-10', '2026-11', null, null, null, null),
  ('move_nov', '1e9b6c93-c267-44fd-bc69-30317fcfe157', null, '08-07', 'water', 3830, '2026-10', '2026-11', null, null, null, null),
  ('add', 'oct26-wb-08-07-sewerage', 'hp-unit-691bdb2049108e03a4e4e725', '08-07', 'sewerage', 9425, null, '2026-10', '2026-10-01', null, null, 'Indah Water (sewerage) bill, Oct 2026 (owner workbook)'),
  ('unrecord', 'af91ab77-b5ff-4f48-a225-ed7b3a0caa4c', null, 'A-58-08', 'sewerage', 9000, '2026-07', '2026-10', null, null, null, 'Indah Water Jul 2026, paid on AutoCount HPV-2610-237 in October 2026 and charged then (owner workbook)'),
  ('move_unit', '951eed8a-a8ae-48ba-96d5-c422e8a6ec95', 'hp-unit-691b0b4dea2bca03be4796bb', 'A-11-06', 'internet', 9435, '2026-10', '2026-10', null, null, null, ' (Trion A-11-06, as the owner workbook)'),
  ('record_only', '5f5443ad-9d43-4dbd-be23-6643ba255d34', null, 'MK2-09-15', 'sewerage', 13300, '2026-11', '2026-11', null, null, null, ' (record only: Jul-Oct, RM 106.40, was charged in October 2026 as the owner workbook; November, RM 26.60, is charged on its own line)'),
  ('add', 'nov26-indah-mk2-09-15', 'hp-unit-693a6c136bb7b003a32ebb7d', 'MK2-09-15', 'sewerage', 2660, null, '2026-11', '2026-11-30', '2026-11-01', '2026-11-30', 'Indah Water Nov 2026: November of the RM 133.00 bill for Jul-Nov (PRQ-2611-376); Jul-Oct, RM 106.40, was charged in October 2026 (owner workbook)'),
  ('record_only', 'ee1dd162-c042-474c-8cd8-f75893d3e401', null, '08-07', 'sewerage', 11470, '2026-11', '2026-11', null, null, null, ' (record only: RM 94.25 of it was charged in October 2026 as the owner workbook; the rest, RM 20.45, is charged on its own line)'),
  ('add', 'nov26-indah-08-07', 'hp-unit-691bdb2049108e03a4e4e725', '08-07', 'sewerage', 2045, null, '2026-11', '2026-11-30', '2026-11-01', '2026-11-30', 'Indah Water Nov 2026: the rest of the RM 114.70 bill for Jul-Nov (PRQ-2611-377); RM 94.25 of it was charged in October 2026 (owner workbook)'),
  ('record_only', '14cc8725-0e9a-44ff-97cf-fca09a828825', null, 'A-11-01', 'sewerage', 9000, '2026-10', '2026-10', null, null, null, ' (record only: the same Indah Water bill as PRQ-2611-375, account 11539295639 for Jul-Dec 2026, charged once in December)');

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from oct26_util f join expenses e on e.id = f.id where f.op <> 'add';
  if found_n = 0 then
    raise notice '0408: none of these October 2026 bills is here (an empty database): nothing to do';
    return;
  end if;
  -- Every row as it was checked on 30 Nov 2026.
  select string_agg(f.op || ' ' || f.id, ', ') into bad
    from oct26_util f left join expenses e on e.id = f.id left join units u on u.id = e.unit_id
   where f.op <> 'add'
     and (e.id is null or u.unit_code <> f.unit_code or e.amount <> f.amount_sen or e.deduct_month <> f.from_month
          or e.charge_to <> 'owner' or e.record_only <> (f.op = 'unrecord'));
  if bad is not null then raise exception '0408: not as checked on 30 Nov 2026: %', bad; end if;
  select string_agg(f.id, ', ') into bad from oct26_util f
   where f.op = 'add' and (exists (select 1 from expenses e where e.id = f.id) or not exists (select 1 from units u where u.id = f.unit_id));
  if bad is not null then raise exception '0408: already added, or no such unit: %', bad; end if;

  update expenses e set deduct_month = f.to_month, rolled = true from oct26_util f where f.op = 'move_nov' and e.id = f.id;
  update expenses e set deduct_month = f.to_month from oct26_util f where f.op = 'move_sep' and e.id = f.id;
  update expenses e set record_only = true, description = e.description || f.note from oct26_util f where f.op = 'record_only' and e.id = f.id;
  update expenses e set record_only = false, deduct_month = f.to_month, rolled = true, description = f.note
    from oct26_util f where f.op = 'unrecord' and e.id = f.id;
  update expenses e set unit_id = f.unit_id, description = e.description || f.note from oct26_util f where f.op = 'move_unit' and e.id = f.id;
  insert into expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, rolled, record_only, charge_to,
                        period_from, period_to, created_at)
  select f.id, f.unit_id, f.category, f.note, f.amount_sen, 'MYR', f.incurred_on, f.to_month, false, false, 'owner',
         f.period_from, f.period_to, stamp
    from oct26_util f where f.op = 'add';

  -- After: every row where it was meant to go (a month locked for the unit rolls a bill on).
  select string_agg(f.op || ' ' || f.id || ' -> ' || coalesce(e.deduct_month, '?'), ', ') into bad
    from oct26_util f left join expenses e on e.id = f.id
   where e.id is null or e.deduct_month <> f.to_month or e.record_only <> (f.op = 'record_only')
      or (f.op = 'move_unit' and e.unit_id <> f.unit_id);
  if bad is not null then raise exception '0408: not where it was meant to go (unlock October utilities first): %', bad; end if;
end $$;
