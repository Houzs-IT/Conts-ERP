-- APPLIED to production on 9 Dec 2026 as migration 0458 (migrate-production.yml, --only=0458, the dry run first), after
-- 0457 and #1648 were merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations
-- keeps its row. It said: "0458: 172 tracker months and 5 grr_units stored; 28 October units on 27 statements as
-- finance's (top-ups RM 4,194.20)". Checked after (live): A-39-01 October share 2,603.25, top-up 496.75, payout 3,100.00.
-- Undo: 2026-12-09-0458-undo.sql.
--
-- 0458_package_d_trackers_october: one-off data fix, Package D (PS YGRR) as on finance's October 2026 statements
-- (finance, 9 Dec 2026: "10月和之前可以照着我的版本更改数目，要不然我做11月的报告是那个历史数据会不同"; the list
-- PACKAGE_D_HISTORY_CHECK.xlsx: "the list is good"). Needs 0457.
--
-- 1. grr_units: the split pairs C-12-10 and C-30-10 share one guarantee each, A + B ("both units combine together and
--    calculate"); D-26-13's guarantee year starts on 1 Sep 2026 ("profit sharing runs from sep26 - aug27 ... dont
--    change the guarantee start date"), its contract untouched.
-- 2. grr_history: 172 months of 43 trackers (43 statements, Apr to Oct 2026), each month's share (Monthly
--    Rental) and what was paid before O2 (Owner less Last Month Total), read from the Guaranteed Rent Subsidy Tracker
--    page of each OIR YTD PACKD statement of 31 Oct 2026. Every row was checked: Owner is the larger of Last Month Total
--    + Monthly Rental and GRR Monthly (D-38-07 May: nothing paid, the RM 100.00 paid in June), and each GRR Monthly is
--    the ERP contract's guarantee earned to that month (D-26-13 from 1 Sep 2026; the pairs on A + B).
-- 3. The October 2026 statements (made here, finalised, no payout recorded: October was paid from the owner workbook)
--    as finance's: the owner's share is finance's (the sen moved from or to the operator's share line, income and
--    deductions as they are; on a pair, unit A) and the top-up finance paid is added as a "GRR top-up" line.
--    28 units on 27 statements; the others agree already. Top-ups RM 4,194.20, shares -0.12.
--   ASTRUM-S2928      share   811.31 ->   811.31  top-up   156.43  payout before O2 967.74
--   ASTRUM-S3012      share   798.24 ->   798.26  top-up   701.74  payout before O2 1,500.00
--   ASTRUM-S3411      share   160.92 ->   160.92  top-up    32.63  payout before O2 193.55
--   CONTINEW-B2603A   share 2,662.56 -> 2,662.56  top-up   337.44  payout before O2 3,000.00
--   SKYLINE-A13A03    share 3,242.25 -> 3,242.24                   payout before O2 3,242.24
--   SKYLINE-A3007     share 2,714.76 -> 2,714.75  top-up    91.71  payout before O2 2,806.46
--   SKYLINE-A3901     share 2,603.27 -> 2,603.25  top-up   496.75  payout before O2 3,100.00
--   SKYLINE-A4607     share 3,190.85 -> 3,190.83                   payout before O2 3,190.83
--   SKYLINE-B1912     share 3,273.10 -> 3,273.09                   payout before O2 3,273.09
--   SKYLINE-B3115     share 2,108.46 -> 2,108.47                   payout before O2 2,108.47
--   SKYLINE-B3201     share 2,313.92 -> 2,313.91                   payout before O2 2,313.91
--   SKYLINE-C1013     share 2,233.29 -> 2,233.28  top-up   167.98  payout before O2 2,401.26
--   SKYLINE-C1109     share 2,995.94 -> 2,995.93                   payout before O2 2,995.93
--   SKYLINE-C1210(A)  share 2,084.21 -> 2,084.19                   payout before O2 2,084.19
--   SKYLINE-C13A05    share 2,714.18 -> 2,714.17                   payout before O2 2,714.17
--   SKYLINE-C1609     share 2,702.30 -> 2,702.29                   payout before O2 2,702.29
--   SKYLINE-C2705     share 3,433.94 -> 3,433.95                   payout before O2 3,433.95
--   SKYLINE-C3010(A)  share 2,352.38 -> 2,352.37                   payout before O2 2,352.37
--   SKYLINE-D1505     share 2,832.85 -> 2,832.85  top-up   267.15  payout before O2 3,100.00
--   SKYLINE-D2105     share 4,320.51 -> 4,320.47                   payout before O2 4,320.47
--   SKYLINE-D23A03A   share 1,808.11 -> 1,808.14  top-up 1,185.41  payout before O2 2,993.55
--   SKYLINE-D2513     share 3,727.07 -> 3,727.09                   payout before O2 3,727.09
--   SKYLINE-D2613     share 3,277.79 -> 3,277.80                   payout before O2 3,277.80
--   SKYLINE-D3503     share 2,967.08 -> 2,967.08  top-up   132.92  payout before O2 3,100.00
--   SKYLINE-D4006     share 2,653.16 -> 2,653.15  top-up   446.85  payout before O2 3,100.00
--   SKYLINE-D4512     share 2,947.41 -> 2,947.40                   payout before O2 2,947.40
--   SKYLINE-D4608     share 4,102.23 -> 4,102.22                   payout before O2 4,102.22
--   SKYLINE-D4711     share 2,741.11 -> 2,741.11  top-up   177.19  payout before O2 2,918.30
--    Each statement's totals are worked out again from its lines, as the import and 0456 do.
--
-- Pre-checks: every unit and statement is there, each statement is finalised, made here and has no payout, and each
-- unit's share, operator's share and top-up are as read on 9 Dec 2026. A unit already at its new figures counts as
-- done; a mix stops it with nothing changed. History and grr_units rows already there must agree. On an empty database
-- nothing changes, and run again it changes nothing.
-- One history line per statement ("Data fix 0458", statement.update) with the statement, its units and lines before.
--
-- REVERSAL: DELETE FROM pos.grr_history; DELETE FROM pos.grr_units; and put each statement back from its history line.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0458, dry run first, after
-- 0457.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  -- unit, key, guarantee year's first day, note
  grr constant text[][] := array[
    ['hp-unit-6a45ef174367b003d9034e10', 'SKYLINE-C1210', null, 'SKYLINE-C1210(A): split pair, one guarantee on A + B (finance 9 Dec 2026)'],
    ['hp-unit-6a45ef7f1bb763041083b771', 'SKYLINE-C1210', null, 'SKYLINE-C1210(B): split pair, one guarantee on A + B (finance 9 Dec 2026)'],
    ['hp-unit-6a4b2f1365f71003c10d920e', 'SKYLINE-C3010', null, 'SKYLINE-C3010(A): split pair, one guarantee on A + B (finance 9 Dec 2026)'],
    ['hp-unit-6a4b305ee5ebf503c92e9a81', 'SKYLINE-C3010', null, 'SKYLINE-C3010(B): split pair, one guarantee on A + B (finance 9 Dec 2026)'],
    ['hp-unit-6aa0dc3861a37f04538d29df', 'hp-unit-6aa0dc3861a37f04538d29df', '2026-09-01', 'SKYLINE-D2613: profit sharing runs Sep 2026 - Aug 2027; contract and guarantee dates unchanged (finance 9 Dec 2026)']
  ];
  -- key, month, share, paid before O2 (sen)
  hist constant text[][] := array[
    ['wb-unit-astrum-s2928', '2026-10', '81131', '96774'],
    ['hp-unit-6ab2515f906508046e6dabfe', '2026-10', '79826', '150000'],
    ['wb-unit-astrum-s3411', '2026-10', '16092', '19355'],
    ['hp-unit-691ae3e4453057039247a3d7', '2026-09', '188880', '300000'],
    ['hp-unit-691ae3e4453057039247a3d7', '2026-10', '266256', '300000'],
    ['hp-unit-6a1980898b7aab040db1f2a0', '2026-05', '0', '10000'],
    ['hp-unit-6a1980898b7aab040db1f2a0', '2026-06', '271903', '310000'],
    ['hp-unit-6a1980898b7aab040db1f2a0', '2026-07', '358675', '358675'],
    ['hp-unit-6a1980898b7aab040db1f2a0', '2026-08', '215393', '261325'],
    ['hp-unit-6a1980898b7aab040db1f2a0', '2026-09', '225243', '310000'],
    ['hp-unit-6a1980898b7aab040db1f2a0', '2026-10', '324224', '324224'],
    ['hp-unit-6a0c1db78991e103b804dd9b', '2026-05', '112519', '140000'],
    ['hp-unit-6a0c1db78991e103b804dd9b', '2026-06', '279192', '310000'],
    ['hp-unit-6a0c1db78991e103b804dd9b', '2026-07', '324728', '324728'],
    ['hp-unit-6a0c1db78991e103b804dd9b', '2026-08', '354183', '354183'],
    ['hp-unit-6a0c1db78991e103b804dd9b', '2026-09', '268560', '268560'],
    ['hp-unit-6a0c1db78991e103b804dd9b', '2026-10', '322377', '322377'],
    ['hp-unit-6a45f06a778db293728c9f10', '2026-07', '301888', '301888'],
    ['hp-unit-6a45f06a778db293728c9f10', '2026-08', '415195', '415195'],
    ['hp-unit-6a45f06a778db293728c9f10', '2026-09', '367491', '367491'],
    ['hp-unit-6a45f06a778db293728c9f10', '2026-10', '401133', '401133'],
    ['hp-unit-6a0c1e0cc7814608dafcbce0', '2026-05', '109736', '140000'],
    ['hp-unit-6a0c1e0cc7814608dafcbce0', '2026-06', '296241', '310000'],
    ['hp-unit-6a0c1e0cc7814608dafcbce0', '2026-07', '359697', '359697'],
    ['hp-unit-6a0c1e0cc7814608dafcbce0', '2026-08', '333463', '333463'],
    ['hp-unit-6a0c1e0cc7814608dafcbce0', '2026-09', '266194', '266194'],
    ['hp-unit-6a0c1e0cc7814608dafcbce0', '2026-10', '271475', '280646'],
    ['hp-unit-6a2fb493a6f2c80d4519abd4', '2026-06', '91835', '196333'],
    ['hp-unit-6a2fb493a6f2c80d4519abd4', '2026-07', '311493', '311493'],
    ['hp-unit-6a2fb493a6f2c80d4519abd4', '2026-08', '352223', '352223'],
    ['hp-unit-6a2fb493a6f2c80d4519abd4', '2026-09', '213975', '266284'],
    ['hp-unit-6a2fb493a6f2c80d4519abd4', '2026-10', '260325', '310000'],
    ['hp-unit-69e603238de24b2e146ffc26', '2026-04', '82982', '113667'],
    ['hp-unit-69e603238de24b2e146ffc26', '2026-05', '276362', '310000'],
    ['hp-unit-69e603238de24b2e146ffc26', '2026-06', '327057', '327057'],
    ['hp-unit-69e603238de24b2e146ffc26', '2026-07', '434900', '434900'],
    ['hp-unit-69e603238de24b2e146ffc26', '2026-08', '367150', '367150'],
    ['hp-unit-69e603238de24b2e146ffc26', '2026-09', '345015', '345015'],
    ['hp-unit-69e603238de24b2e146ffc26', '2026-10', '347635', '347635'],
    ['hp-unit-6a3501ba6cf82d03fd36fe8b', '2026-06', '118355', '134333'],
    ['hp-unit-6a3501ba6cf82d03fd36fe8b', '2026-07', '383756', '383756'],
    ['hp-unit-6a3501ba6cf82d03fd36fe8b', '2026-08', '402534', '402534'],
    ['hp-unit-6a3501ba6cf82d03fd36fe8b', '2026-09', '360741', '360741'],
    ['hp-unit-6a3501ba6cf82d03fd36fe8b', '2026-10', '319083', '319083'],
    ['hp-unit-6a2fb4dc52b7763556743387', '2026-06', '-6000', '173333'],
    ['hp-unit-6a2fb4dc52b7763556743387', '2026-07', '316781', '316781'],
    ['hp-unit-6a2fb4dc52b7763556743387', '2026-08', '305641', '305641'],
    ['hp-unit-6a2fb4dc52b7763556743387', '2026-09', '223724', '223724'],
    ['hp-unit-6a2fb4dc52b7763556743387', '2026-10', '327309', '327309'],
    ['hp-unit-6a45f0d6925b5203c183a766', '2026-07', '272926', '272926'],
    ['hp-unit-6a45f0d6925b5203c183a766', '2026-08', '294043', '294043'],
    ['hp-unit-6a45f0d6925b5203c183a766', '2026-09', '231612', '231612'],
    ['hp-unit-6a45f0d6925b5203c183a766', '2026-10', '227556', '227556'],
    ['hp-unit-6a2fb568da7e9f03b7ec5cfe', '2026-06', '46495', '139333'],
    ['hp-unit-6a2fb568da7e9f03b7ec5cfe', '2026-07', '230420', '230420'],
    ['hp-unit-6a2fb568da7e9f03b7ec5cfe', '2026-08', '271151', '271151'],
    ['hp-unit-6a2fb568da7e9f03b7ec5cfe', '2026-09', '223197', '223197'],
    ['hp-unit-6a2fb568da7e9f03b7ec5cfe', '2026-10', '210847', '210847'],
    ['hp-unit-6a8800a1b0aa51048a09fefc', '2026-08', '28338', '32258'],
    ['hp-unit-6a8800a1b0aa51048a09fefc', '2026-09', '224468', '224468'],
    ['hp-unit-6a8800a1b0aa51048a09fefc', '2026-10', '231391', '231391'],
    ['hp-unit-6a686a1561e7fb03c5ba6ec4', '2026-07', '0', '33548'],
    ['hp-unit-6a686a1561e7fb03c5ba6ec4', '2026-08', '312393', '312393'],
    ['hp-unit-6a686a1561e7fb03c5ba6ec4', '2026-09', '227481', '227481'],
    ['hp-unit-6a686a1561e7fb03c5ba6ec4', '2026-10', '223328', '240126'],
    ['hp-unit-6a4b309decc7f603ef709f51', '2026-07', '176999', '176999'],
    ['hp-unit-6a4b309decc7f603ef709f51', '2026-08', '341210', '341210'],
    ['hp-unit-6a4b309decc7f603ef709f51', '2026-09', '262589', '262589'],
    ['hp-unit-6a4b309decc7f603ef709f51', '2026-10', '299593', '299593'],
    ['SKYLINE-C1210', '2026-06', '0', '246667'],
    ['SKYLINE-C1210', '2026-07', '373182', '373182'],
    ['SKYLINE-C1210', '2026-08', '371215', '371215'],
    ['SKYLINE-C1210', '2026-09', '389807', '389807'],
    ['SKYLINE-C1210', '2026-10', '349642', '349642'],
    ['hp-unit-6a8fc2068f987b04912f740c', '2026-08', '61689', '61689'],
    ['hp-unit-6a8fc2068f987b04912f740c', '2026-09', '259783', '259783'],
    ['hp-unit-6a8fc2068f987b04912f740c', '2026-10', '226722', '226722'],
    ['hp-unit-6a4b30d5e5ebf503c92f2933', '2026-07', '217566', '217566'],
    ['hp-unit-6a4b30d5e5ebf503c92f2933', '2026-08', '355315', '355315'],
    ['hp-unit-6a4b30d5e5ebf503c92f2933', '2026-09', '225661', '225661'],
    ['hp-unit-6a4b30d5e5ebf503c92f2933', '2026-10', '271417', '271417'],
    ['hp-unit-6a460a9174e1b303b9bb410d', '2026-07', '196150', '243871'],
    ['hp-unit-6a460a9174e1b303b9bb410d', '2026-08', '304575', '304575'],
    ['hp-unit-6a460a9174e1b303b9bb410d', '2026-09', '292694', '292694'],
    ['hp-unit-6a460a9174e1b303b9bb410d', '2026-10', '289693', '289693'],
    ['hp-unit-6a54ccc9ee01c103b936f5a3', '2026-07', '144029', '167742'],
    ['hp-unit-6a54ccc9ee01c103b936f5a3', '2026-08', '303858', '303858'],
    ['hp-unit-6a54ccc9ee01c103b936f5a3', '2026-09', '262370', '262370'],
    ['hp-unit-6a54ccc9ee01c103b936f5a3', '2026-10', '270229', '270229'],
    ['hp-unit-6a460a64778db29372aa35db', '2026-07', '96272', '243871'],
    ['hp-unit-6a460a64778db29372aa35db', '2026-08', '389362', '389362'],
    ['hp-unit-6a460a64778db29372aa35db', '2026-09', '264474', '264474'],
    ['hp-unit-6a460a64778db29372aa35db', '2026-10', '336390', '336390'],
    ['hp-unit-6a45f00c925b5203c1829f1b', '2026-06', '0', '33333'],
    ['hp-unit-6a45f00c925b5203c1829f1b', '2026-07', '236425', '236425'],
    ['hp-unit-6a45f00c925b5203c1829f1b', '2026-08', '273553', '273553'],
    ['hp-unit-6a45f00c925b5203c1829f1b', '2026-09', '245442', '245442'],
    ['hp-unit-6a45f00c925b5203c1829f1b', '2026-10', '189921', '189921'],
    ['hp-unit-6a4609ee925b5203c1a0da14', '2026-07', '246084', '261935'],
    ['hp-unit-6a4609ee925b5203c1a0da14', '2026-08', '349719', '349719'],
    ['hp-unit-6a4609ee925b5203c1a0da14', '2026-09', '282132', '282132'],
    ['hp-unit-6a4609ee925b5203c1a0da14', '2026-10', '259158', '259158'],
    ['hp-unit-6a460a229bc91d040632c6f2', '2026-07', '217143', '261935'],
    ['hp-unit-6a460a229bc91d040632c6f2', '2026-08', '269864', '280000'],
    ['hp-unit-6a460a229bc91d040632c6f2', '2026-09', '267072', '280000'],
    ['hp-unit-6a460a229bc91d040632c6f2', '2026-10', '343395', '343395'],
    ['SKYLINE-C3010', '2026-07', '316048', '327419'],
    ['SKYLINE-C3010', '2026-08', '469445', '469445'],
    ['SKYLINE-C3010', '2026-09', '321100', '321100'],
    ['SKYLINE-C3010', '2026-10', '385894', '385894'],
    ['hp-unit-6a686a4608c52503b93b6ba2', '2026-07', '-4000', '25806'],
    ['hp-unit-6a686a4608c52503b93b6ba2', '2026-08', '221338', '221338'],
    ['hp-unit-6a686a4608c52503b93b6ba2', '2026-09', '172543', '178662'],
    ['hp-unit-6a686a4608c52503b93b6ba2', '2026-10', '229051', '229051'],
    ['hp-unit-6a7d2d64027cceffd5aa445b', '2026-08', '198042', '250000'],
    ['hp-unit-6a7d2d64027cceffd5aa445b', '2026-09', '293976', '310000'],
    ['hp-unit-6a7d2d64027cceffd5aa445b', '2026-10', '283285', '310000'],
    ['hp-unit-6a6869e040807203b5e8d24e', '2026-07', '50206', '60000'],
    ['hp-unit-6a6869e040807203b5e8d24e', '2026-08', '353297', '353297'],
    ['hp-unit-6a6869e040807203b5e8d24e', '2026-09', '178266', '266703'],
    ['hp-unit-6a6869e040807203b5e8d24e', '2026-10', '432047', '432047'],
    ['hp-unit-6a7d2dc40824e803d789028d', '2026-10', '180814', '299355'],
    ['hp-unit-6a45f09fdcf17b03bc41bdf7', '2026-07', '336782', '336782'],
    ['hp-unit-6a45f09fdcf17b03bc41bdf7', '2026-08', '260719', '273218'],
    ['hp-unit-6a45f09fdcf17b03bc41bdf7', '2026-09', '235481', '310000'],
    ['hp-unit-6a45f09fdcf17b03bc41bdf7', '2026-10', '328180', '328180'],
    ['hp-unit-6a59d3113f03f303bc30c2fd', '2026-07', '-3317', '130000'],
    ['hp-unit-6a59d3113f03f303bc30c2fd', '2026-08', '337703', '337703'],
    ['hp-unit-6a59d3113f03f303bc30c2fd', '2026-09', '303205', '303205'],
    ['hp-unit-6a59d3113f03f303bc30c2fd', '2026-10', '372709', '372709'],
    ['hp-unit-6aa0dc3861a37f04538d29df', '2026-09', '268618', '310000'],
    ['hp-unit-6aa0dc3861a37f04538d29df', '2026-10', '327780', '327780'],
    ['hp-unit-6a7d40e0fad9ab03fa41b938', '2026-08', '212893', '250000'],
    ['hp-unit-6a7d40e0fad9ab03fa41b938', '2026-09', '239529', '310000'],
    ['hp-unit-6a7d40e0fad9ab03fa41b938', '2026-10', '296708', '310000'],
    ['hp-unit-6a197fc405c61517451a7ddd', '2026-05', '0', '0'],
    ['hp-unit-6a197fc405c61517451a7ddd', '2026-06', '273696', '320000'],
    ['hp-unit-6a197fc405c61517451a7ddd', '2026-07', '342973', '342973'],
    ['hp-unit-6a197fc405c61517451a7ddd', '2026-08', '315706', '315706'],
    ['hp-unit-6a197fc405c61517451a7ddd', '2026-09', '346116', '346116'],
    ['hp-unit-6a197fc405c61517451a7ddd', '2026-10', '251544', '251544'],
    ['hp-unit-6a880150fd3dc0045594a4fb', '2026-09', '80115', '165333'],
    ['hp-unit-6a880150fd3dc0045594a4fb', '2026-10', '265315', '310000'],
    ['hp-unit-6a38f999f8a16f03bfffaed3', '2026-06', '51455', '103333'],
    ['hp-unit-6a38f999f8a16f03bfffaed3', '2026-07', '366624', '366624'],
    ['hp-unit-6a38f999f8a16f03bfffaed3', '2026-08', '311962', '311962'],
    ['hp-unit-6a38f999f8a16f03bfffaed3', '2026-09', '279416', '279416'],
    ['hp-unit-6a38f999f8a16f03bfffaed3', '2026-10', '321235', '321235'],
    ['hp-unit-6a3b8481784bb603dbe9494e', '2026-06', '27733', '103333'],
    ['hp-unit-6a3b8481784bb603dbe9494e', '2026-07', '389003', '389003'],
    ['hp-unit-6a3b8481784bb603dbe9494e', '2026-08', '424217', '424217'],
    ['hp-unit-6a3b8481784bb603dbe9494e', '2026-09', '283270', '283270'],
    ['hp-unit-6a3b8481784bb603dbe9494e', '2026-10', '325116', '325116'],
    ['hp-unit-6a3b84b782213203fd1eb6fb', '2026-06', '37703', '103333'],
    ['hp-unit-6a3b84b782213203fd1eb6fb', '2026-07', '378279', '378279'],
    ['hp-unit-6a3b84b782213203fd1eb6fb', '2026-08', '297655', '297655'],
    ['hp-unit-6a3b84b782213203fd1eb6fb', '2026-09', '289003', '289003'],
    ['hp-unit-6a3b84b782213203fd1eb6fb', '2026-10', '294740', '294740'],
    ['hp-unit-6a3b84f1a0ebd403ef749d01', '2026-06', '81789', '126667'],
    ['hp-unit-6a3b84f1a0ebd403ef749d01', '2026-07', '459853', '459853'],
    ['hp-unit-6a3b84f1a0ebd403ef749d01', '2026-08', '452579', '452579'],
    ['hp-unit-6a3b84f1a0ebd403ef749d01', '2026-09', '439489', '439489'],
    ['hp-unit-6a3b84f1a0ebd403ef749d01', '2026-10', '410222', '410222'],
    ['hp-unit-6a686b14b4fac103eddb7776', '2026-07', '0', '20000'],
    ['hp-unit-6a686b14b4fac103eddb7776', '2026-08', '279882', '310000'],
    ['hp-unit-6a686b14b4fac103eddb7776', '2026-09', '328170', '328170'],
    ['hp-unit-6a686b14b4fac103eddb7776', '2026-10', '274111', '291830'],
    ['hp-unit-6a3b8523e9569d03ef07141f', '2026-06', '66542', '103333'],
    ['hp-unit-6a3b8523e9569d03ef07141f', '2026-07', '349584', '349584'],
    ['hp-unit-6a3b8523e9569d03ef07141f', '2026-08', '290240', '290240'],
    ['hp-unit-6a3b8523e9569d03ef07141f', '2026-09', '441584', '441584'],
    ['hp-unit-6a3b8523e9569d03ef07141f', '2026-10', '473461', '473461']
  ];
  -- statement, unit, share now, operator now, share change, top-up, guarantee earned to Oct, top-up line text (sen)
  fix constant text[][] := array[
    ['5aa5b635-18c9-4e00-a743-29c38c767495', 'wb-unit-astrum-s2928', '81131', '20283', '0', '15643', '96774', 'GRR top-up (guarantee earned 2026-10 to 2026-10 RM 967.74; owner received to date RM 811.31)'],
    ['7b90d84d-e24e-4726-a886-154dc9a2e4a3', 'hp-unit-6ab2515f906508046e6dabfe', '79824', '19956', '2', '70174', '150000', 'GRR top-up (guarantee earned 2026-10 to 2026-10 RM 1500.00; owner received to date RM 798.26)'],
    ['51957f30-e439-4b8d-a8bf-99476ccafe37', 'wb-unit-astrum-s3411', '16092', '4023', '0', '3263', '19355', 'GRR top-up (guarantee earned 2026-10 to 2026-10 RM 193.55; owner received to date RM 160.92)'],
    ['074ef5c2-da58-457d-907e-c164eb25660f', 'hp-unit-691ae3e4453057039247a3d7', '266256', '88752', '0', '33744', '600000', 'GRR top-up (guarantee earned 2026-09 to 2026-10 RM 6000.00; owner received to date RM 5662.56)'],
    ['2cfe7d1f-fd66-4456-96bb-b465d29ade7a', 'hp-unit-6a1980898b7aab040db1f2a0', '324225', '108075', '-1', '0', '0', ''],
    ['7693e4b1-19f0-4b95-b675-5fb79a8d9666', 'hp-unit-6a0c1e0cc7814608dafcbce0', '271476', '116347', '-1', '9171', '1690000', 'GRR top-up (guarantee earned 2026-05 to 2026-10 RM 16900.00; owner received to date RM 16808.29)'],
    ['46e073f4-0bfd-479a-97c3-5d85dc06ebdd', 'hp-unit-6a2fb493a6f2c80d4519abd4', '260327', '111568', '-2', '49675', '1436333', 'GRR top-up (guarantee earned 2026-06 to 2026-10 RM 14363.33; owner received to date RM 13866.58)'],
    ['5ddcb247-2bf6-4bcd-b68a-d4feea59302d', 'hp-unit-6a3501ba6cf82d03fd36fe8b', '319085', '106361', '-2', '0', '0', ''],
    ['5232d0aa-a1aa-4b30-8ef8-5d0dc368217b', 'hp-unit-6a2fb4dc52b7763556743387', '327310', '109103', '-1', '0', '0', ''],
    ['ea571635-9d7a-4297-89df-cf88d398d2aa', 'hp-unit-6a2fb568da7e9f03b7ec5cfe', '210846', '90363', '1', '0', '0', ''],
    ['6a93fff3-d78b-45e9-a8d0-5ffd54e03ea4', 'hp-unit-6a8800a1b0aa51048a09fefc', '231392', '77130', '-1', '0', '0', ''],
    ['7ed207ad-79d6-40d5-a07e-ae89cdbe2c2c', 'hp-unit-6a686a1561e7fb03c5ba6ec4', '223329', '95712', '-1', '16798', '813548', 'GRR top-up (guarantee earned 2026-07 to 2026-10 RM 8135.48; owner received to date RM 7967.50)'],
    ['d1832e79-3379-4b50-82cf-01ce973998d9', 'hp-unit-6a4b309decc7f603ef709f51', '299594', '99864', '-1', '0', '0', ''],
    ['366b7a6f-9725-4fab-bfac-282ae79eded7', 'hp-unit-6a45ef174367b003d9034e10', '208421', '69473', '-2', '0', '0', ''],
    ['d1832e79-3379-4b50-82cf-01ce973998d9', 'hp-unit-6a4b30d5e5ebf503c92f2933', '271418', '90472', '-1', '0', '0', ''],
    ['10bf40a7-9798-47b1-ba65-48ba779e4290', 'hp-unit-6a54ccc9ee01c103b936f5a3', '270230', '90076', '-1', '0', '0', ''],
    ['c43f1229-5967-4d58-8492-365db929f956', 'hp-unit-6a460a229bc91d040632c6f2', '343394', '85849', '1', '0', '0', ''],
    ['e4559cd7-9913-45c5-b650-92627800d5ce', 'hp-unit-6a4b2f1365f71003c10d920e', '235238', '78412', '-1', '0', '0', ''],
    ['82188329-9680-4fdc-b5f2-8ddb442a0ffd', 'hp-unit-6a7d2d64027cceffd5aa445b', '283285', '121408', '0', '26715', '870000', 'GRR top-up (guarantee earned 2026-08 to 2026-10 RM 8700.00; owner received to date RM 8432.85)'],
    ['b5a677cd-2126-4bd8-b8fe-eb21c15a2e61', 'hp-unit-6a6869e040807203b5e8d24e', '432051', '144017', '-4', '0', '0', ''],
    ['3c8cc844-9a55-44df-93fe-cb01c916e4da', 'hp-unit-6a7d2dc40824e803d789028d', '180811', '60270', '3', '118541', '299355', 'GRR top-up (guarantee earned 2026-10 to 2026-10 RM 2993.55; owner received to date RM 1808.14)'],
    ['1bee9c3f-643b-4356-a764-1c44c59d9147', 'hp-unit-6a59d3113f03f303bc30c2fd', '372707', '159732', '2', '0', '0', ''],
    ['40963cb2-87db-41c8-b1b3-70d6f3c7c56b', 'hp-unit-6aa0dc3861a37f04538d29df', '327779', '81945', '1', '0', '0', ''],
    ['7c91b4d3-bbc0-424b-8055-88f73b37b4d5', 'hp-unit-6a7d40e0fad9ab03fa41b938', '296708', '127161', '0', '13292', '870000', 'GRR top-up (guarantee earned 2026-08 to 2026-10 RM 8700.00; owner received to date RM 8567.08)'],
    ['272b5fe8-dc2d-4038-ab2c-324aaa2f9611', 'hp-unit-6a880150fd3dc0045594a4fb', '265316', '88438', '-1', '44685', '475333', 'GRR top-up (guarantee earned 2026-09 to 2026-10 RM 4753.33; owner received to date RM 4306.48)'],
    ['a3862093-949f-44c6-b566-6b04eca622aa', 'hp-unit-6a3b84b782213203fd1eb6fb', '294741', '98247', '-1', '0', '0', ''],
    ['1e2cf715-ac76-45a8-8e07-d41c870e093f', 'hp-unit-6a3b84f1a0ebd403ef749d01', '410223', '136741', '-1', '0', '0', ''],
    ['989dd46a-7002-4afc-8267-8d64b45c28ae', 'hp-unit-6a686b14b4fac103eddb7776', '274111', '117476', '0', '17719', '950000', 'GRR top-up (guarantee earned 2026-07 to 2026-10 RM 9500.00; owner received to date RM 9322.81)']
  ];
  i int;
  s record;
  u record;
  l record;
  t record;
  todo int := 0;
  done_already int := 0;
  sid text;
  copy jsonb;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not exists (select 1 from units where id = fix[1][2]) then
    raise notice '0458: the Package D units are not here (an empty database): nothing to do';
    return;
  end if;

  -- 1 and 2: insert, then everything there must be as listed.
  for i in 1 .. array_length(grr, 1) loop
    insert into grr_units (unit_id, grr_key, year_starts_on, note, created_at) values (grr[i][1], grr[i][2], grr[i][3], grr[i][4], stamp)
      on conflict (unit_id) do nothing;
    if not exists (select 1 from grr_units where unit_id = grr[i][1] and grr_key = grr[i][2] and year_starts_on is not distinct from grr[i][3]) then
      raise exception '0458: grr_units % is there already with other figures', grr[i][1];
    end if;
  end loop;
  for i in 1 .. array_length(hist, 1) loop
    insert into grr_history (grr_key, month, share, received, source, created_at)
      values (hist[i][1], hist[i][2], hist[i][3]::int, hist[i][4]::int, 'Tracker, OIR YTD PACKD 31 Oct 2026 (data fix 0458)', stamp)
      on conflict (grr_key, month) do nothing;
    if not exists (select 1 from grr_history where grr_key = hist[i][1] and month = hist[i][2] and share = hist[i][3]::int and received = hist[i][4]::int) then
      raise exception '0458: grr_history % % is there already with other figures', hist[i][1], hist[i][2];
    end if;
  end loop;

  -- 3: every statement finalised, made here, no payout; every unit as read, or already done.
  for i in 1 .. array_length(fix, 1) loop
    select * into s from owner_statements where id = fix[i][1] for update;
    if not found then raise exception '0458: statement % is not here', fix[i][1]; end if;
    if s.state <> 'finalised' or s.source <> 'generated' or s.period_start <> '2026-10-01' then
      raise exception '0458: statement % is % (%), %, not a finalised October statement made here', fix[i][1], s.state, s.source, s.period_start;
    end if;
    if exists (select 1 from payouts where statement_id = fix[i][1]) then raise exception '0458: statement % has a payout', fix[i][1]; end if;
    select * into u from statement_units where statement_id = fix[i][1] and unit_id = fix[i][2] for update;
    if not found then raise exception '0458: unit % is not on statement %', fix[i][2], fix[i][1]; end if;
    if u.payout_before_adjustments = fix[i][3]::int + fix[i][5]::int + fix[i][6]::int and coalesce(u.top_up, 0) = fix[i][6]::int
       and u.operator_share = fix[i][4]::int - fix[i][5]::int then
      done_already := done_already + 1;
    elsif u.payout_before_adjustments = fix[i][3]::int and coalesce(u.top_up, 0) = 0 and u.operator_share = fix[i][4]::int
       and exists (select 1 from statement_lines where statement_id = fix[i][1] and unit_id = fix[i][2] and line_type = 'management_fee' and amount = -fix[i][4]::int) then
      todo := todo + 1;
    else
      raise exception '0458: unit % on statement % is payout RM %, top-up RM %, operator RM %, not as read (RM %, 0, RM %)', fix[i][2], fix[i][1],
        u.payout_before_adjustments / 100.0, coalesce(u.top_up, 0) / 100.0, u.operator_share / 100.0, fix[i][3]::int / 100.0, fix[i][4]::int / 100.0;
    end if;
  end loop;
  if todo = 0 then raise notice '0458: trackers stored; the % October units are at their new figures already', array_length(fix, 1); return; end if;
  if done_already > 0 then raise exception '0458: % of the October units are changed already and % are not', done_already, todo; end if;

  for sid in select distinct fix[k][1] from generate_subscripts(fix, 1) k loop
    select * into s from owner_statements where id = sid;
    copy := jsonb_build_object('statement', to_jsonb(s),
      'units', (select jsonb_agg(to_jsonb(x)) from statement_units x where x.statement_id = sid),
      'lines', (select jsonb_agg(to_jsonb(x) order by x.sort_order) from statement_lines x where x.statement_id = sid));
    for i in 1 .. array_length(fix, 1) loop
      continue when fix[i][1] <> sid;
      select * into l from statement_lines where statement_id = sid and unit_id = fix[i][2] and line_type = 'management_fee' order by sort_order limit 1;
      if fix[i][5]::int <> 0 then update statement_lines set amount = amount + fix[i][5]::int where id = l.id; end if;
      if fix[i][6]::int <> 0 then
        update statement_lines set sort_order = sort_order + 1 where statement_id = sid and sort_order > l.sort_order;
        insert into statement_lines (id, statement_id, unit_id, line_type, category, description, occurred_on, amount, sort_order)
          values (gen_random_uuid()::text, sid, fix[i][2], 'adjustment', 'guarantee_top_up', fix[i][8], '2026-10-31', fix[i][6]::int, l.sort_order + 1);
      end if;
      update statement_units
         set operator_share = operator_share - fix[i][5]::int, top_up = fix[i][6]::int,
             guarantee = case when fix[i][6]::int > 0 then fix[i][7]::int else guarantee end,
             payout_before_adjustments = payout_before_adjustments + fix[i][5]::int + fix[i][6]::int,
             net_payout = net_payout + fix[i][5]::int + fix[i][6]::int
       where statement_id = sid and unit_id = fix[i][2];
    end loop;
    select coalesce(sum(amount) filter (where line_type = 'gross'), 0) as gross,
           coalesce(-sum(amount) filter (where line_type = 'management_fee'), 0) as fee,
           coalesce(-sum(amount) filter (where line_type = 'expense'), 0) as costs,
           coalesce(sum(amount) filter (where line_type = 'adjustment'), 0) as adjust,
           coalesce(sum(amount), 0) as net
      into t from statement_lines where statement_id = sid;
    if t.net <> (select sum(net_payout) from statement_units where statement_id = sid) then
      raise exception '0458: statement % lines add up to RM %, its units to RM %', sid, t.net / 100.0, (select sum(net_payout) from statement_units where statement_id = sid) / 100.0;
    end if;
    update owner_statements set gross_booking_value = t.gross, management_fee = t.fee, expenses_total = t.costs, adjustments_total = t.adjust, net_payout = t.net where id = sid;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0458', 'statement.update', 'owner_statements', sid, copy::text,
       jsonb_build_object('net_payout', t.net, 'reason', 'Package D October as on finance''s statement (owner share and GRR top-up), finance 9 Dec 2026')::text,
       'system', stamp);
  end loop;

  raise notice '0458: % tracker months and % grr_units stored; % October units on % statements as finance''s (top-ups RM 4,194.20)',
    array_length(hist, 1), array_length(grr, 1), array_length(fix, 1), 27;
end $$;
