-- APPLIED to production on 2 Dec 2026 as migration 0426 (migrate-production.yml, --only=0426). Kept here, not in
-- migrations-pg: a one-off fix of 140 production cleans; public.pos_migrations keeps its row. Checked after: every
-- clean finished in November 2026 (755) carries a price; those cleans come to owner RM 66,252.00 and cleaner pay
-- RM 58,077.00 (before: RM 54,064.00 and RM 47,454.00 on 615 priced).

-- REVERSAL: update pos.tasks set amount = null, cleaner_pay = null where id in (the 140 ids below); and, on the 134 of
-- them that had no service item (all but 1c8e937f…, 39ab16fc…, 3f8efb0f…, dbe72e2a…, e43faa91…, eede730a…), set
-- service_item_id = null too.
--
-- 140 cleans finished in November 2026 carry no price: no owner price (pos.tasks.amount) and no cleaner pay
-- (pos.tasks.cleaner_pay), so job profit and the coming Cleaning P&L leave them out. A finished clean is priced once, when
-- it is finished, from the price list in force on the clean's own day (functions/_lib/cleaning.ts chargeClean):
--   68 were scheduled on 28-31 October, before any price list (the list starts 1 Nov 2026);
--   71 were finished on 2-10 November, before that list was entered (10 Nov 2026, 21:25 Malaysia time);
--   1, 08-07's deep clean of 17 November, was finished while the unit had no beds recorded.
-- chew, 2 Dec 2026: "可以补上差价，但是这个工作是 10 月的就会是 10 月的，11 月就是 11 月的" — fill the prices in; a job of
-- October stays October's, of November November's (reports read the clean's own day, as pricing does).
--
-- Each takes the list from 1 Nov 2026 (the only one): its clean type's item (Standard clean, Deep clean) at the unit's
-- number of beds (settings cleaning.bedPricing = count; a floor mattress or a sofa bed is not counted), a unit's own
-- figure from 1 Nov winning field by field (11 units set their own owner price; MK2-27-16 its cleaner pay too) — what the
-- price list gives a clean finished today. The 68 October jobs take the same list, as there was none before it.
-- In all: owner RM 12,188.00, cleaner pay RM 10,623.00 (company RM 1,565.00); the 68 October jobs RM 5,935.00 /
-- RM 5,155.00, the 72 November jobs RM 6,253.00 / RM 5,468.00.
--
-- Only pos.tasks.amount, cleaner_pay and an empty service_item_id are written. No owner charge (pos.expenses) is made or
-- changed: owners' statements read their cleaning from pos.expenses, never from these fields.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0426, dry run first.
-- Pre-checks, as checked on 2 Dec 2026: each of the 140 is a finished clean with neither price nor pay. On an empty
-- database (none of the ids exist) it changes nothing.
set local search_path = pos, public, extensions;
set local lock_timeout = '5s';

create temp table nov26_clean_prices (task_id text primary key, amount integer not null, cleaner_pay integer not null, item_id text not null) on commit drop;
insert into nov26_clean_prices values
  ('3055bf22-fcb5-4d70-8ba4-37fc71b85a95', 8000, 7000, 'svc-clean-standard'), -- 1-45-10 turnover 2026-10-28 beds:2
  ('c0d52c33-9a88-4835-a45a-da2c55feebe0', 11000, 10000, 'svc-clean-standard'), -- A-12-06 turnover 2026-10-28 beds:4
  ('207874d7-f0ac-4bd8-853b-7e290e987701', 8000, 7000, 'svc-clean-standard'), -- A-20-05 turnover 2026-10-28 beds:2
  ('3f114793-738b-440a-a6f5-c8af2cc7fb45', 8000, 7000, 'svc-clean-standard'), -- B-17-03A turnover 2026-10-28 beds:2
  ('b20400bb-7def-40cb-a34e-866bc2455093', 8000, 7000, 'svc-clean-standard'), -- B-22-03A turnover 2026-10-28 beds:2
  ('30abbd0e-6430-4da2-ac1b-776226da15a4', 8000, 7000, 'svc-clean-standard'), -- B-23A-06 turnover 2026-10-28 beds:2
  ('cf837456-5848-423c-b11d-1fc1f8879f5c', 6500, 6000, 'svc-clean-standard'), -- B-32-01 turnover 2026-10-28 beds:1
  ('462c0f30-328b-44e3-966f-09d72a40af72', 8000, 8500, 'svc-clean-standard'), -- B-33-06 turnover 2026-10-28 beds:3
  ('8448e524-1cf1-4e22-a882-de652c1855fe', 8000, 7000, 'svc-clean-standard'), -- B-50-03 turnover 2026-10-28 beds:2
  ('833861a3-557b-4b61-a67f-da846578dcf2', 8000, 7000, 'svc-clean-standard'), -- B1-18-11 turnover 2026-10-28 beds:2
  ('a3a3fe90-fba3-4cbe-b7c5-26894a989a94', 8000, 7000, 'svc-clean-standard'), -- C-12-10 (B) turnover 2026-10-28 beds:2
  ('0fb9ba18-e0d4-451c-955b-e9e3a83c32e7', 8000, 7000, 'svc-clean-standard'), -- C-15-13A turnover 2026-10-28 beds:2
  ('810275c2-1d81-409c-af8a-b684ec8a8bfb', 11000, 8500, 'svc-clean-standard'), -- D-48-09 turnover 2026-10-28 beds:3
  ('57ba596d-531e-4a50-a7c1-f78d279ed971', 8000, 7000, 'svc-clean-standard'), -- 08-07 turnover 2026-10-29 beds:2
  ('e799feb4-d56d-43eb-aab6-8d723ec694ef', 8000, 7000, 'svc-clean-standard'), -- A-58-08 turnover 2026-10-29 beds:2
  ('678d91b8-ece4-4214-8925-a07a93434a07', 8000, 7000, 'svc-clean-standard'), -- B-16-05 (A) turnover 2026-10-29 beds:2
  ('90ea08f0-34f5-4da9-954d-b04ecf3337e4', 8000, 7000, 'svc-clean-standard'), -- B-26-03A turnover 2026-10-29 beds:2
  ('5bb6217e-c593-4089-9abc-554067a90f7e', 8000, 7000, 'svc-clean-standard'), -- B-31-11 turnover 2026-10-29 beds:2
  ('a5a07d3e-3371-4acf-8861-b50e60893aed', 8000, 7000, 'svc-clean-standard'), -- C-13-16 turnover 2026-10-29 beds:2
  ('e0397150-62c9-4974-8c81-898885237b0b', 6500, 6000, 'svc-clean-standard'), -- C-25-12 turnover 2026-10-29 beds:1
  ('6a152e71-101d-4b12-949a-dac21fd92c95', 11000, 8500, 'svc-clean-standard'), -- D-18-03 turnover 2026-10-29 beds:3
  ('21669618-d18e-4de8-9cb1-0508eab17e80', 10000, 8500, 'svc-clean-standard'), -- D-35-03 turnover 2026-10-29 beds:3
  ('08730afb-0549-49b0-a0d6-27f691b1a721', 10000, 8500, 'svc-clean-standard'), -- D-47-11 turnover 2026-10-29 beds:3
  ('a2878d47-3384-4e81-bcd3-dba4a168a76a', 10000, 8500, 'svc-clean-standard'), -- A-26-03A turnover 2026-10-30 beds:3
  ('e6c98070-fe20-4199-8507-ec3e62340d4a', 10000, 8500, 'svc-clean-standard'), -- A-39-01 turnover 2026-10-30 beds:3
  ('60ed8aee-2ce9-4ee8-a66b-2839b8d3f724', 8000, 7000, 'svc-clean-standard'), -- B-13-11 turnover 2026-10-30 beds:2
  ('0c8baca9-1d4b-4a17-bfbb-acb003299ff1', 8000, 7000, 'svc-clean-standard'), -- B-17-03A turnover 2026-10-30 beds:2
  ('d0652dc0-5fcc-4a0b-aaac-820fa4930eac', 8000, 7000, 'svc-clean-standard'), -- B-18-08 turnover 2026-10-30 beds:2
  ('1705116a-46f7-4d54-90be-7b65d172b172', 8000, 7000, 'svc-clean-standard'), -- B-32-02 turnover 2026-10-30 beds:2
  ('0a2a96d9-35e2-4896-b278-62186b12a540', 8000, 7000, 'svc-clean-standard'), -- B-52-05 turnover 2026-10-30 beds:2
  ('10234dde-2b64-4e37-b3b2-d43265fed63a', 8000, 7000, 'svc-clean-standard'), -- B-57-06 turnover 2026-10-30 beds:2
  ('1cf7dc3f-bd3f-40a5-adbc-a0bf94e0126f', 8000, 7000, 'svc-clean-standard'), -- B1-18-13 turnover 2026-10-30 beds:2
  ('793f822d-177e-457a-8f2a-e5f0d8c92c00', 8000, 7000, 'svc-clean-standard'), -- C-13-13A turnover 2026-10-30 beds:2
  ('fb4bcc01-8a96-4cc2-ae1f-c66268a7ec0a', 8000, 7000, 'svc-clean-standard'), -- C-15-13A turnover 2026-10-30 beds:2
  ('a0a06887-a3b1-4006-a665-019b2928977c', 8000, 7000, 'svc-clean-standard'), -- C-27-01 turnover 2026-10-30 beds:2
  ('fbd768cf-156e-4f94-8358-44f8046e935e', 8000, 7000, 'svc-clean-standard'), -- C-30-10 (A) turnover 2026-10-30 beds:2
  ('f12df8f1-fffb-4c6a-ab16-7d3947f024df', 8000, 7000, 'svc-clean-standard'), -- C-35-03 turnover 2026-10-30 beds:2
  ('c100efb5-34c6-4bab-b2d3-8e9872355092', 8000, 7000, 'svc-clean-standard'), -- C-35-07 turnover 2026-10-30 beds:2
  ('a09df698-978a-4e1f-b2f9-e813b31bf62f', 10000, 8500, 'svc-clean-standard'), -- D-25-11 turnover 2026-10-30 beds:3
  ('90ec4e62-0543-4323-a6b2-75a5199e2899', 10000, 8500, 'svc-clean-standard'), -- D-40-06 turnover 2026-10-30 beds:3
  ('ba88ea86-04b6-4f79-86ba-5ee6de13c51a', 10000, 8500, 'svc-clean-standard'), -- D-42-02 turnover 2026-10-30 beds:3
  ('fc953ec8-5a64-409a-8178-21fa2555bdcb', 11000, 8500, 'svc-clean-standard'), -- D-48-09 turnover 2026-10-30 beds:3
  ('44ca62e4-4de9-46db-b3fc-f9b01f53f0e0', 13500, 13000, 'svc-clean-standard'), -- MK2-27-16 turnover 2026-10-30 beds:4
  ('8d9e0d19-0573-4cba-8bd4-58e0ef6de0b1', 6500, 6000, 'svc-clean-standard'), -- S-30-12 turnover 2026-10-30 beds:1
  ('1ca51ec0-02d6-4247-89d9-2fa32a032516', 8000, 7000, 'svc-clean-standard'), -- 1-45-10 turnover 2026-10-31 beds:2
  ('d5b1aa31-a271-4356-935e-602ea8525964', 8000, 8500, 'svc-clean-standard'), -- 15-3A turnover 2026-10-31 beds:3
  ('4d2de2f2-25e2-4169-9b2e-7a38740405e9', 11000, 10000, 'svc-clean-standard'), -- A-12-06 turnover 2026-10-31 beds:4
  ('4d2c17bf-462d-4fc6-bae2-ee4c39c56512', 10000, 8500, 'svc-clean-standard'), -- A-18-11 turnover 2026-10-31 beds:3
  ('c5059084-878c-40d1-88d5-8df27b2c9951', 10000, 8500, 'svc-clean-standard'), -- A-25-13 turnover 2026-10-31 beds:3
  ('fca9d5f8-42cc-43d0-9487-ab1cebe75160', 11000, 8500, 'svc-clean-standard'), -- A-40-05 turnover 2026-10-31 beds:3
  ('5ad20aac-1f89-476c-bbac-d9cdce685785', 10000, 8500, 'svc-clean-standard'), -- A-46-07 turnover 2026-10-31 beds:3
  ('b7e2e3d1-8ee3-4332-8a1f-b5f955959460', 10000, 8500, 'svc-clean-standard'), -- A2-21-03A turnover 2026-10-31 beds:3
  ('b5c198dc-04b2-4897-8531-d839a51f6548', 8000, 7000, 'svc-clean-standard'), -- B-13-11 turnover 2026-10-31 beds:2
  ('73c5949f-33d2-404e-871a-c6de6bb3e623', 8000, 7000, 'svc-clean-standard'), -- B-19-12 turnover 2026-10-31 beds:2
  ('cd0629cc-3742-486d-a7d5-cca0c806ee44', 8000, 7000, 'svc-clean-standard'), -- B-23A-06 turnover 2026-10-31 beds:2
  ('598c46bb-08ad-4311-bd5b-877e39590600', 8000, 7000, 'svc-clean-standard'), -- B-26-03A turnover 2026-10-31 beds:2
  ('cfde7e23-db18-41c3-bfc9-820889dc62f8', 8000, 7000, 'svc-clean-standard'), -- B-56-05 turnover 2026-10-31 beds:2
  ('50e8e81e-e12c-4f6f-8f3f-d1cb42974415', 8000, 7000, 'svc-clean-standard'), -- B-56-06 (A) turnover 2026-10-31 beds:2
  ('2d0de011-5367-4ff4-a90b-65ba6b8ecff9', 8000, 7000, 'svc-clean-standard'), -- B-64-10 turnover 2026-10-31 beds:2
  ('e64d3d08-d7a3-49ae-bba6-20c47c9c6fab', 8000, 7000, 'svc-clean-standard'), -- C-11-08 turnover 2026-10-31 beds:2
  ('fb71d406-8bba-4bfd-bbc4-c43ac8d53e27', 8000, 7000, 'svc-clean-standard'), -- C-11-09 turnover 2026-10-31 beds:2
  ('842421bb-0f40-432e-adbf-98dbda0abb6d', 8000, 7000, 'svc-clean-standard'), -- C-20-08 turnover 2026-10-31 beds:2
  ('dbd3a4fb-b452-4d61-a454-8157edc5f9b5', 8000, 7000, 'svc-clean-standard'), -- C-30-10 (B) turnover 2026-10-31 beds:2
  ('4cbe6c87-4794-453b-a1b1-d717b5d31aee', 11000, 8500, 'svc-clean-standard'), -- D-15-05 turnover 2026-10-31 beds:3
  ('8ef7dca6-0deb-43d0-b4b4-22e65b09daa8', 10000, 8500, 'svc-clean-standard'), -- D-42-02 turnover 2026-10-31 beds:3
  ('965428a3-47a0-47b4-9eee-83abc4a69708', 11000, 8500, 'svc-clean-standard'), -- D-46-08 turnover 2026-10-31 beds:3
  ('f9d07368-ee0c-4082-9228-a5a98477237a', 10000, 8500, 'svc-clean-standard'), -- D-49-03A turnover 2026-10-31 beds:3
  ('9317712d-9476-421a-999c-e2f182e25a37', 6500, 6000, 'svc-clean-standard'), -- S-22-04 turnover 2026-10-31 beds:1
  ('52c082fc-2e3b-42c7-83dc-425304237954', 8000, 7000, 'svc-clean-standard'), -- 08-07 turnover 2026-11-01 beds:2
  ('16af49aa-1e19-41ce-86e1-eacc55185220', 8000, 8500, 'svc-clean-standard'), -- 15-3A turnover 2026-11-01 beds:3
  ('62f1073d-2f9e-4b54-8fc3-55bc68a40d6b', 10000, 8500, 'svc-clean-standard'), -- A-26-03A turnover 2026-11-01 beds:3
  ('358455c9-f235-4086-ac39-72f6c73be1fb', 10000, 8500, 'svc-clean-standard'), -- A-39-01 turnover 2026-11-01 beds:3
  ('0a264dc5-8490-4423-a91a-95ac407bd5c2', 10000, 8500, 'svc-clean-standard'), -- A-47-12 turnover 2026-11-01 beds:3
  ('375df448-0c8d-4a8a-bd41-c8fb257508e1', 10000, 8500, 'svc-clean-standard'), -- A2-21-03A turnover 2026-11-01 beds:3
  ('eb3c4eae-a3c6-43e7-82a7-c79e6cdfbb56', 8500, 7000, 'svc-clean-standard'), -- B-04-11 turnover 2026-11-01 beds:2
  ('460c3201-0785-4c33-9c3f-1ca896d93774', 8000, 7000, 'svc-clean-standard'), -- B-13-11 turnover 2026-11-01 beds:2
  ('8234bec9-4c28-4ee4-845e-6dbd007c1526', 8000, 7000, 'svc-clean-standard'), -- B-19-12 turnover 2026-11-01 beds:2
  ('4b101ec9-0531-4b2f-b040-5b17b5a9bd92', 8000, 7000, 'svc-clean-standard'), -- B-26-03A turnover 2026-11-01 beds:2
  ('359d0468-da16-4e46-aa0f-3a0ceea5cc82', 8000, 7000, 'svc-clean-standard'), -- B-32-02 turnover 2026-11-01 beds:2
  ('c32198c0-103f-48ec-8ea2-913fa4b010b6', 6500, 7000, 'svc-clean-standard'), -- B-33-02 turnover 2026-11-01 beds:2
  ('f77fe6e0-7dbf-4ed6-8593-2bb2cb16bce4', 8000, 8500, 'svc-clean-standard'), -- B-33-06 turnover 2026-11-01 beds:3
  ('7e8ac83b-6632-4878-8dc6-5df3f0c7ec10', 8000, 7000, 'svc-clean-standard'), -- B-38-03A turnover 2026-11-01 beds:2
  ('d2cefd4e-0b1f-40e3-aefc-dc68d9911740', 8000, 7000, 'svc-clean-standard'), -- B-50-03 turnover 2026-11-01 beds:2
  ('61a504a3-9b6d-421f-87a9-e27e506038fd', 8000, 7000, 'svc-clean-standard'), -- B-52-05 turnover 2026-11-01 beds:2
  ('838f42d3-d40c-472a-a37f-576618cdaebf', 8000, 7000, 'svc-clean-standard'), -- B-56-05 turnover 2026-11-01 beds:2
  ('7fccb827-f81a-48e4-aa49-2e250c723290', 8000, 7000, 'svc-clean-standard'), -- B-56-06 (A) turnover 2026-11-01 beds:2
  ('93c98bab-39aa-4c6e-a47d-4120eb12d9f7', 8000, 7000, 'svc-clean-standard'), -- B-57-06 turnover 2026-11-01 beds:2
  ('9f0c73c1-b1bd-4d05-a903-9f9b8dcc460d', 8000, 7000, 'svc-clean-standard'), -- B-64-10 turnover 2026-11-01 beds:2
  ('84bdd384-7e42-4704-9b6a-414fdc110d15', 8000, 7000, 'svc-clean-standard'), -- B1-18-13 turnover 2026-11-01 beds:2
  ('b4756761-fea0-45c5-811c-365a8c438c41', 8000, 7000, 'svc-clean-standard'), -- C-10-13 turnover 2026-11-01 beds:2
  ('a26df78d-b8a8-482c-9afb-326a32857d31', 8000, 7000, 'svc-clean-standard'), -- C-11-08 turnover 2026-11-01 beds:2
  ('9090700b-4eb8-4bb9-bab0-5a2a25405199', 8000, 7000, 'svc-clean-standard'), -- C-12-10 (A) turnover 2026-11-01 beds:2
  ('4a415c12-0e61-49be-a6a2-45e56f882401', 8000, 7000, 'svc-clean-standard'), -- C-13-13A turnover 2026-11-01 beds:2
  ('00b4957b-90fc-41e8-80da-8e82af7dc184', 8000, 7000, 'svc-clean-standard'), -- C-13A-05 turnover 2026-11-01 beds:2
  ('7ce728ed-3569-47dc-9f25-cdfbfcf6e086', 8000, 7000, 'svc-clean-standard'), -- C-16-09 turnover 2026-11-01 beds:2
  ('2d07e944-9b74-4ee6-8102-47f9c2e3eb44', 8000, 7000, 'svc-clean-standard'), -- C-20-08 turnover 2026-11-01 beds:2
  ('30b89e9e-237a-49ab-b3ce-3a6b09c0af70', 8000, 7000, 'svc-clean-standard'), -- C-27-01 turnover 2026-11-01 beds:2
  ('2519a589-bf72-4726-b0af-9762b05a0b81', 8000, 7000, 'svc-clean-standard'), -- C-30-10 (A) turnover 2026-11-01 beds:2
  ('4ea21ef6-d015-4742-ad3a-db800a417566', 8000, 7000, 'svc-clean-standard'), -- C-35-03 turnover 2026-11-01 beds:2
  ('d215bf4d-66c4-45d7-a8a9-42e9812357bd', 8000, 7000, 'svc-clean-standard'), -- C-37-13A turnover 2026-11-01 beds:2
  ('afe2aa6b-472f-4cd4-b886-22b2555b1d45', 10000, 8500, 'svc-clean-standard'), -- D-19-06 turnover 2026-11-01 beds:3
  ('7b3df34c-e549-41c4-aa98-41e40da64249', 10000, 8500, 'svc-clean-standard'), -- D-33-12 turnover 2026-11-01 beds:3
  ('b5ef0c9c-27d2-4460-81a1-c4be862bd20f', 10000, 8500, 'svc-clean-standard'), -- D-42-02 turnover 2026-11-01 beds:3
  ('a568eef5-8fe5-4ea7-ba60-f62dff51901a', 10000, 8500, 'svc-clean-standard'), -- D-45-01 turnover 2026-11-01 beds:3
  ('617befe4-ef92-4da8-8104-b01e40ad63a0', 11000, 8500, 'svc-clean-standard'), -- D-45-12 turnover 2026-11-01 beds:3
  ('73681dbb-0def-4dc9-b3b6-58afe3decb69', 10000, 8500, 'svc-clean-standard'), -- D-47-13 turnover 2026-11-01 beds:3
  ('7930baa5-4df6-41a6-be0d-f0766f662e21', 11000, 8500, 'svc-clean-standard'), -- D-48-09 turnover 2026-11-01 beds:3
  ('690cbe2f-546c-4518-b52b-38b0b96a9abd', 6500, 6000, 'svc-clean-standard'), -- S-22-04 turnover 2026-11-01 beds:1
  ('3449f0ac-9759-41a5-8516-963ec5564299', 6500, 6000, 'svc-clean-standard'), -- S-30-12 turnover 2026-11-01 beds:1
  ('e212d01f-eb20-4349-8bde-2487a178dc51', 8000, 7000, 'svc-clean-standard'), -- 08-07 turnover 2026-11-02 beds:2
  ('347e21a7-08d7-41a5-a607-14af23dd16d4', 8000, 7000, 'svc-clean-standard'), -- 1-45-10 turnover 2026-11-02 beds:2
  ('d09063b6-d2cf-4bb3-aa09-2d91b5dc3f3d', 11000, 10000, 'svc-clean-standard'), -- A-12-06 turnover 2026-11-02 beds:4
  ('a05bc46b-4db0-4a1b-a698-bbca0cc7b8ba', 10000, 8500, 'svc-clean-standard'), -- A-18-11 turnover 2026-11-02 beds:3
  ('537bbf9b-0134-49dd-85e2-a7e364454a6c', 10000, 8500, 'svc-clean-standard'), -- A-25-13 turnover 2026-11-02 beds:3
  ('16834069-bdec-44f6-9c39-89113cdf0476', 8000, 7000, 'svc-clean-standard'), -- A-32-02 turnover 2026-11-02 beds:2
  ('f1e59a43-b8b5-459f-a1c4-607cf6b591cf', 8000, 7000, 'svc-clean-standard'), -- A-58-08 turnover 2026-11-02 beds:2
  ('452b690c-b8c0-4cbf-97a0-d5c73a486e7d', 8500, 7000, 'svc-clean-standard'), -- B-04-11 turnover 2026-11-02 beds:2
  ('dbe72e2a-a64e-4cc9-a2c1-c1498706a6d0', 8000, 7000, 'svc-clean-standard'), -- B-16-05 (A) turnover 2026-11-02 beds:2
  ('eede730a-18f1-44b7-b96a-c8f9c002d689', 8000, 7000, 'svc-clean-standard'), -- B-17-05 (B) turnover 2026-11-02 beds:2
  ('39ab16fc-98a5-46b7-a5ac-f9b9b0c7c369', 8000, 7000, 'svc-clean-standard'), -- B-18-08 turnover 2026-11-02 beds:2
  ('838ac248-7b56-4125-8567-5505a38bb030', 8000, 7000, 'svc-clean-standard'), -- B-22-03A turnover 2026-11-02 beds:2
  ('e43faa91-cc0c-4617-9caf-95f4784494b4', 8000, 7000, 'svc-clean-standard'), -- B-23A-06 turnover 2026-11-02 beds:2
  ('e95eee80-0013-4c8b-b5e0-b1787e201fc3', 8000, 7000, 'svc-clean-standard'), -- B-31-11 turnover 2026-11-02 beds:2
  ('3e0dfe04-6caf-4b92-9e91-e52344700b4b', 8000, 7000, 'svc-clean-standard'), -- B-31-15 turnover 2026-11-02 beds:2
  ('3f5176c2-628e-4c6b-b6b9-27487e989418', 8000, 7000, 'svc-clean-standard'), -- B1-18-11 turnover 2026-11-02 beds:2
  ('4aa6b8a6-b0a6-4802-a0e0-484d1aab02cd', 8000, 7000, 'svc-clean-standard'), -- C-11-08 turnover 2026-11-02 beds:2
  ('51c9b48b-1d57-4b99-9859-45a5d1b2f49d', 8000, 7000, 'svc-clean-standard'), -- C-12-10 (B) turnover 2026-11-02 beds:2
  ('c0774854-95bd-4d81-9ebb-f00ba6bc465b', 8000, 7000, 'svc-clean-standard'), -- C-15-13A turnover 2026-11-02 beds:2
  ('6488ddd4-812e-494c-b4a3-46d50ed87938', 6500, 6000, 'svc-clean-standard'), -- C-25-12 turnover 2026-11-02 beds:1
  ('f54b8b54-332c-428a-ae12-7728970833e8', 8000, 7000, 'svc-clean-standard'), -- C-27-05 turnover 2026-11-02 beds:2
  ('f7d175ee-b80d-4d1f-8b1b-333bf205f362', 8000, 7000, 'svc-clean-standard'), -- C-30-10 (B) turnover 2026-11-02 beds:2
  ('637a0245-b1d0-4d32-9212-a14598105da0', 8000, 7000, 'svc-clean-standard'), -- C-31-03A turnover 2026-11-02 beds:2
  ('ae0d7ed2-4105-41ec-be50-5f0c95ce7e3e', 11000, 8500, 'svc-clean-standard'), -- D-15-05 turnover 2026-11-02 beds:3
  ('3cc1b72b-63d3-45d6-b87f-072d0b9a8b62', 10000, 8500, 'svc-clean-standard'), -- D-26-13 turnover 2026-11-02 beds:3
  ('c575816e-9e71-4875-b80a-96eb616f14f8', 10000, 8500, 'svc-clean-standard'), -- D-35-03 turnover 2026-11-02 beds:3
  ('33d94e98-e6ce-43d3-b11f-90956da087f1', 10000, 8500, 'svc-clean-standard'), -- D-40-06 turnover 2026-11-02 beds:3
  ('00a47180-9e90-41af-b86d-3c8ec93a94dd', 11000, 8500, 'svc-clean-standard'), -- D-46-08 turnover 2026-11-02 beds:3
  ('1c8e937f-a520-4435-ba37-d7f86cd25b6f', 8000, 7000, 'svc-clean-standard'), -- MK2-09-15 turnover 2026-11-02 beds:2
  ('dbd01367-3cf1-4eed-8f7c-407425728994', 13500, 13000, 'svc-clean-standard'), -- MK2-27-16 turnover 2026-11-02 beds:4
  ('3f8efb0f-ac1a-4867-b019-e18af6165edc', 13800, 13800, 'svc-clean-deep'); -- 08-07 deep_clean 2026-11-17 beds:2

do $$
declare
  listed integer;
  present integer;
  ready integer;
  changed integer;
begin
  select count(*) into listed from nov26_clean_prices;
  if listed <> 140 then raise exception '0426: expected 140 listed cleans, found %', listed; end if;
  select count(*) into present from pos.tasks t join nov26_clean_prices f on f.task_id = t.id;
  -- An empty database (a fresh or test one) holds none of them: nothing to do.
  if present = 0 then
    raise notice '0426: none of the 140 cleans exist here; nothing changed.';
    return;
  end if;
  -- As checked on 2 Dec 2026: every one a finished clean with neither price nor pay.
  select count(*) into ready from pos.tasks t join nov26_clean_prices f on f.task_id = t.id
    where t.completed_at is not null and t.kind in ('turnover', 'deep_clean') and t.amount is null and t.cleaner_pay is null;
  if ready <> 140 then
    raise exception '0426: expected 140 finished cleans with no price and no pay, found % (of % present). Nothing changed.', ready, present;
  end if;

  update pos.tasks t set amount = f.amount, cleaner_pay = f.cleaner_pay, service_item_id = coalesce(t.service_item_id, f.item_id)
    from nov26_clean_prices f
    where f.task_id = t.id and t.amount is null and t.cleaner_pay is null;
  get diagnostics changed = row_count;
  if changed <> 140 then raise exception '0426: expected to price 140 cleans, priced %. Nothing changed.', changed; end if;

  -- Checked after: the totals as worked out on 2 Dec 2026.
  if (select sum(t.amount) from pos.tasks t join nov26_clean_prices f on f.task_id = t.id) <> 1218800
     or (select sum(t.cleaner_pay) from pos.tasks t join nov26_clean_prices f on f.task_id = t.id) <> 1062300 then
    raise exception '0426: the totals after do not come to owner RM 12,188.00 and cleaner pay RM 10,623.00. Nothing changed.';
  end if;
end $$;
