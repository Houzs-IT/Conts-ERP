-- APPLIED to production on 4 Dec 2026 (17:30 Malaysian time) as migration 0446 (migrate-production.yml, --only=0446,
-- the dry run first). Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps
-- its row.
-- Checked after: the nine bills are no longer record only and are deducted in November 2026, at the same amounts,
-- dates, references and periods, the three October water bills as late bills; their nine O2 lines are gone and no owner
-- line points at them; November 2026's Unit report shows Utilities of RM 663.85 for B-22-03A, 598.30 for B-17-03A,
-- 416.02 for A-32-02 and 38.30 for A-20-05; November 2026 is still provisional for three of the owners, and B-17-03A's
-- owner still has no November statement.
-- Not in it: A-20-05's November electricity (RM 312.25, PRQ-2611-010), scanned on 13 Nov 2026 while the contract had
-- ended, had its whole bill on O2 too. Its owner line had been reworded "the owner's own part" when the bill's amount
-- was corrected on 20 Nov 2026, so the search for "days outside the contract" did not find it. It was put back by hand
-- on 4 Dec 2026 at 17:37 on Utility bills, its owner's own part set to RM 0.00 (chew: "放回"): A-20-05's November
-- Utilities are now RM 350.55, with no O2, and its owner payout is the rent of RM 3,294.34.
--
-- 0446_utility_bills_inside_contract: nine utility bills scanned while their unit's contract in Property OS had ended go
-- back on the shared utilities, deducted in November 2026, and the owner lines that charged each owner the whole bill go
-- (chew, 4 Dec 2026, on CONTINEW-B2203A's empty Utilities for November: "然后为什么这utilities 是空的？"; asked whether the
-- nine go back on Utilities: "要").
--
-- A scanned bill is split by the unit's contract: the days outside it are the owner's alone (an O2 charge), and when
-- every day is outside, the bill itself is kept for the records only (utilityScan.ts). These four units' contracts said
-- they had ended (B-22-03A's on 19 Sep 2025) until YUAN MIN corrected them on 3 and 4 Dec 2026. The nine bills were
-- scanned between 16 and 26 Nov 2026, so each one was charged to its owner in full as O2 and its unit's Utilities stayed
-- empty. The corrected contracts cover every day of each bill.
--
--   expense                                unit      bill                     RM      deducted until now     its O2 line
--   d8d46e2b-b9a7-4781-8211-f36df8bbc111   A-20-05   water 28/09-28/10         38.30  2026-10, record only   65c60664-33b0-4fb3-864e-bba9fb7df516
--   09c8a401-30dc-4134-bec9-8077f854942e   A-32-02   water 30/09-31/10         34.47  2026-10, record only   c6b197a6-8165-4433-8af0-ace0dfdde14a
--   e0b35729-7b3d-4aba-84da-641eea95f0e4   A-32-02   electricity 07/10-06/11  287.20  2026-11, record only   4a4b84ae-be17-4eea-9059-38cc679e1363
--   32135a2e-e1d2-452d-8d37-11a1b93e86b9   A-32-02   internet 25/11-24/12      94.35  2026-11, record only   3abc80ab-59b0-4699-933c-dcb288fdebf7
--   a4c8957f-655c-41ff-a068-a4e6cf8e8f62   B-17-03A  water 28/09-28/10         61.30  2026-11 late, rec. only bd5f0306-82dd-49a2-bcf0-62a3bb27797c
--   0392b1e0-30e3-449b-91b9-95c9fb1e7574   B-17-03A  electricity 10/10-09/11  537.00  2026-11, record only   3e3a261c-e95a-489b-b855-eed42f08844d
--   9a046231-585e-43a7-94c5-0c727a30861d   B-22-03A  water 28/09-28/10         53.60  2026-10, record only   22de6400-ca7a-45e4-8002-8b37b31ba522
--   7c8562e7-90fa-4ca8-9919-d634ea058bce   B-22-03A  electricity 10/10-09/11  515.90  2026-11, record only   b2f71d9f-aa53-4881-905b-749e9e71b0af
--   bc2a3811-7ac6-4bdc-b1c0-b81ae8fb11d9   B-22-03A  internet 16/11-15/12      94.35  2026-11, record only   51dc1cc7-2db9-4e36-8875-47fd34fd5fbe
--
-- What changes is what Utility bills does when finance sets a scanned bill's owner part to RM 0.00 (PATCH
-- /api/expenses/utilities/bills/:id): the O2 line goes, the bill is no longer record only, and it is deducted in November
-- 2026. Three of them are October water bills that were deducted in October until now, and October 2026 is final for
-- their owners; they are deducted in November 2026 as late bills, like a bill whose own month is closed when it is
-- scanned (B-17-03A's water already is). The amounts, dates, descriptions, references, accounts, scans and payment
-- requests stay as they are. The engine's payment requests carry no owner part, so nothing changes there. The expenses
-- trigger (pos.expenses_deduct_month) keeps the bills in November, since no unit's November utilities are locked
-- (checked below).
--
-- Checked on 4 Dec 2026 (production, read only):
--   - the nine bills are as above: each scanned, charged to the owner, not paid by the owner, not split with another unit;
--   - each has one owner line: its O2 charge of the whole bill, open, dated 1 Nov 2026, for the days outside the contract;
--   - each unit's contract covers every day of its bills now;
--   - November 2026 is provisional for three of the owners, and B-17-03A's owner has no November statement yet;
--   - no November 2026 utilities or O2 lock is on the four units, and no lock keeps a bill or an O2 line.
-- Each check below stops the migration if that changed. Running it again changes nothing. An empty database (a check copy)
-- is left alone.
--
-- REVERSAL (data only, while November 2026 is not final for these owners): the bills record only again in the months
-- they had, and their O2 lines back as they were:
--   update pos.expenses e set record_only = true, deduct_month = v.m, rolled = v.r
--     from (values ('d8d46e2b-b9a7-4781-8211-f36df8bbc111', '2026-10', false), ('09c8a401-30dc-4134-bec9-8077f854942e', '2026-10', false),
--                  ('e0b35729-7b3d-4aba-84da-641eea95f0e4', '2026-11', false), ('32135a2e-e1d2-452d-8d37-11a1b93e86b9', '2026-11', false),
--                  ('a4c8957f-655c-41ff-a068-a4e6cf8e8f62', '2026-11', true),  ('0392b1e0-30e3-449b-91b9-95c9fb1e7574', '2026-11', false),
--                  ('9a046231-585e-43a7-94c5-0c727a30861d', '2026-10', false), ('7c8562e7-90fa-4ca8-9919-d634ea058bce', '2026-11', false),
--                  ('bc2a3811-7ac6-4bdc-b1c0-b81ae8fb11d9', '2026-11', false)) v(id, m, r)
--    where e.id = v.id;
--   insert into pos.owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source,
--                                      expense_id, created_by, created_at, updated_at) values
--     ('65c60664-33b0-4fb3-864e-bba9fb7df516', 'wb-owner-ccac1a7cdb0b607c', 'hp-unit-691aacb9fd73f903b59e570b', 'charge', -3830,
--      'Water 28/09–28/10: 31 of 31 days outside the contract', '2026-11-01', 'WATER-A-20-05', 'open', 'manual',
--      'd8d46e2b-b9a7-4781-8211-f36df8bbc111', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T07:45:33.486Z', '2026-12-01T08:47:42.899Z'),
--     ('c6b197a6-8165-4433-8af0-ace0dfdde14a', 'wb-owner-2596b1a0f282af2b', 'hp-unit-69169e247c356d040228cb1d', 'charge', -3447,
--      'Water 30/09–31/10: 32 of 32 days outside the contract', '2026-11-01', 'WATER-A-32-02', 'open', 'manual',
--      '09c8a401-30dc-4134-bec9-8077f854942e', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T08:10:31.703Z', '2026-12-01T08:47:42.899Z'),
--     ('4a4b84ae-be17-4eea-9059-38cc679e1363', 'wb-owner-2596b1a0f282af2b', 'hp-unit-69169e247c356d040228cb1d', 'charge', -28720,
--      'Electricity 07/10–06/11: 31 of 31 days outside the contract', '2026-11-01', '210311893504', 'open', 'manual',
--      'e0b35729-7b3d-4aba-84da-641eea95f0e4', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-19T09:23:41.348Z', '2026-11-19T09:23:41.348Z'),
--     ('3abc80ab-59b0-4699-933c-dcb288fdebf7', 'wb-owner-2596b1a0f282af2b', 'hp-unit-69169e247c356d040228cb1d', 'charge', -9435,
--      'Internet 25/11–24/12: 30 of 30 days outside the contract', '2026-11-01', '1076365814', 'open', 'manual',
--      '32135a2e-e1d2-452d-8d37-11a1b93e86b9', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-26T04:22:29.520Z', '2026-11-26T04:22:29.520Z'),
--     ('bd5f0306-82dd-49a2-bcf0-62a3bb27797c', 'wb-owner-83a8f2a0d369a5d0', 'hp-unit-691ae2acea2bca03be27b5e5', 'charge', -6130,
--      'Water 28/09–28/10: 31 of 31 days outside the contract', '2026-11-01', 'WATER-B-17-03A', 'open', 'manual',
--      'a4c8957f-655c-41ff-a068-a4e6cf8e8f62', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T07:53:24.874Z', '2026-11-25T07:53:24.874Z'),
--     ('3e3a261c-e95a-489b-b855-eed42f08844d', 'wb-owner-83a8f2a0d369a5d0', 'hp-unit-691ae2acea2bca03be27b5e5', 'charge', -53700,
--      'Electricity 10/10–09/11: 31 of 31 days outside the contract', '2026-11-01', '210235542702', 'open', 'manual',
--      '0392b1e0-30e3-449b-91b9-95c9fb1e7574', 'e55501e7-437e-46ae-ab65-824933eca9ba', '2026-11-16T03:18:01.827Z', '2026-11-16T03:18:01.827Z'),
--     ('22de6400-ca7a-45e4-8002-8b37b31ba522', 'wb-owner-ab58366c67252547', 'hp-unit-69169ed0ae109b29b2bb83c2', 'charge', -5360,
--      'Water 28/09–28/10: 31 of 31 days outside the contract', '2026-11-01', 'WATER-B-22-03A', 'open', 'manual',
--      '9a046231-585e-43a7-94c5-0c727a30861d', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-25T07:56:16.389Z', '2026-12-01T08:47:42.899Z'),
--     ('b2f71d9f-aa53-4881-905b-749e9e71b0af', 'wb-owner-ab58366c67252547', 'hp-unit-69169ed0ae109b29b2bb83c2', 'charge', -51590,
--      'Electricity 10/10–09/11: 31 of 31 days outside the contract', '2026-11-01', '210235170106', 'open', 'manual',
--      '7c8562e7-90fa-4ca8-9919-d634ea058bce', 'e55501e7-437e-46ae-ab65-824933eca9ba', '2026-11-16T03:27:20.490Z', '2026-11-16T03:27:20.490Z'),
--     ('51dc1cc7-2db9-4e36-8875-47fd34fd5fbe', 'wb-owner-ab58366c67252547', 'hp-unit-69169ed0ae109b29b2bb83c2', 'charge', -9435,
--      'Internet 16/11–15/12: 30 of 30 days outside the contract', '2026-11-01', '1076640075', 'open', 'manual',
--      'bc2a3811-7ac6-4bdc-b1c0-b81ae8fb11d9', 'fa304c56-039c-42e3-bb3a-ea7c568b6061', '2026-11-20T04:08:45.215Z', '2026-11-20T04:08:45.215Z');
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0446, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table f0446 (id text primary key, unit_id text not null, unit_code text not null, owner_id text not null,
                         category text not null, amount int not null, incurred_on text not null, period_from text not null,
                         period_to text not null, deduct_was text not null, rolled_was boolean not null, o2_id text not null) on commit drop;
insert into f0446 values
  ('d8d46e2b-b9a7-4781-8211-f36df8bbc111', 'hp-unit-691aacb9fd73f903b59e570b', 'A-20-05', 'wb-owner-ccac1a7cdb0b607c', 'water', 3830,
   '2026-10-31', '2026-09-28', '2026-10-28', '2026-10', false, '65c60664-33b0-4fb3-864e-bba9fb7df516'),
  ('09c8a401-30dc-4134-bec9-8077f854942e', 'hp-unit-69169e247c356d040228cb1d', 'A-32-02', 'wb-owner-2596b1a0f282af2b', 'water', 3447,
   '2026-10-31', '2026-09-30', '2026-10-31', '2026-10', false, 'c6b197a6-8165-4433-8af0-ace0dfdde14a'),
  ('e0b35729-7b3d-4aba-84da-641eea95f0e4', 'hp-unit-69169e247c356d040228cb1d', 'A-32-02', 'wb-owner-2596b1a0f282af2b', 'electricity', 28720,
   '2026-11-30', '2026-10-07', '2026-11-06', '2026-11', false, '4a4b84ae-be17-4eea-9059-38cc679e1363'),
  ('32135a2e-e1d2-452d-8d37-11a1b93e86b9', 'hp-unit-69169e247c356d040228cb1d', 'A-32-02', 'wb-owner-2596b1a0f282af2b', 'internet', 9435,
   '2026-11-30', '2026-11-25', '2026-12-24', '2026-11', false, '3abc80ab-59b0-4699-933c-dcb288fdebf7'),
  ('a4c8957f-655c-41ff-a068-a4e6cf8e8f62', 'hp-unit-691ae2acea2bca03be27b5e5', 'B-17-03A', 'wb-owner-83a8f2a0d369a5d0', 'water', 6130,
   '2026-10-31', '2026-09-28', '2026-10-28', '2026-11', true, 'bd5f0306-82dd-49a2-bcf0-62a3bb27797c'),
  ('0392b1e0-30e3-449b-91b9-95c9fb1e7574', 'hp-unit-691ae2acea2bca03be27b5e5', 'B-17-03A', 'wb-owner-83a8f2a0d369a5d0', 'electricity', 53700,
   '2026-11-30', '2026-10-10', '2026-11-09', '2026-11', false, '3e3a261c-e95a-489b-b855-eed42f08844d'),
  ('9a046231-585e-43a7-94c5-0c727a30861d', 'hp-unit-69169ed0ae109b29b2bb83c2', 'B-22-03A', 'wb-owner-ab58366c67252547', 'water', 5360,
   '2026-10-31', '2026-09-28', '2026-10-28', '2026-10', false, '22de6400-ca7a-45e4-8002-8b37b31ba522'),
  ('7c8562e7-90fa-4ca8-9919-d634ea058bce', 'hp-unit-69169ed0ae109b29b2bb83c2', 'B-22-03A', 'wb-owner-ab58366c67252547', 'electricity', 51590,
   '2026-11-30', '2026-10-10', '2026-11-09', '2026-11', false, 'b2f71d9f-aa53-4881-905b-749e9e71b0af'),
  ('bc2a3811-7ac6-4bdc-b1c0-b81ae8fb11d9', 'hp-unit-69169ed0ae109b29b2bb83c2', 'B-22-03A', 'wb-owner-ab58366c67252547', 'internet', 9435,
   '2026-11-30', '2026-11-16', '2026-12-15', '2026-11', false, '51dc1cc7-2db9-4e36-8875-47fd34fd5fbe');

do $$
declare
  v_month constant text := '2026-11';
  bad text;
begin
  if not exists (select 1 from expenses e join f0446 f on f.id = e.id) then
    raise notice '0446: none of the nine bills here (an empty database): nothing to do';
    return;
  end if;

  -- The nine as scanned: unit, owner, kind, amount, date and period; the owner's to share, not paid by the owner, not
  -- split with another unit. Each is either as it was (record only, in its month) or already back on Utilities.
  select string_agg(f.id || coalesce(' (' || coalesce(nullif(u.unit_code, ''), u.unit_number, '-') || ', owner ' || coalesce(u.owner_id, '-')
                    || ', ' || coalesce(e.category, '-') || ' ' || e.amount || ', ' || coalesce(e.incurred_on, '-')
                    || ', ' || coalesce(e.period_from, '-') || '..' || coalesce(e.period_to, '-') || ', ' || coalesce(e.charge_to, '-')
                    || ', deducted ' || coalesce(e.deduct_month, '-') || case when e.rolled then ', late' else '' end
                    || case when e.record_only then ', record only' else '' end || case when e.owner_paid then ', owner paid' else '' end
                    || case when e.split_of is not null then ', a part of ' || e.split_of else '' end || ')', ' (not there)'), '; ')
    into bad
    from f0446 f left join expenses e on e.id = f.id left join units u on u.id = e.unit_id
   where e.id is null or e.unit_id is distinct from f.unit_id or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code
      or u.owner_id is distinct from f.owner_id or e.category is distinct from f.category or e.amount is distinct from f.amount
      or e.incurred_on is distinct from f.incurred_on or e.period_from is distinct from f.period_from or e.period_to is distinct from f.period_to
      or e.charge_to is distinct from 'owner' or coalesce(e.owner_paid, false) or e.split_of is not null
      or exists (select 1 from expenses x where x.split_of = f.id)
      or not ((e.record_only and e.deduct_month = f.deduct_was and coalesce(e.rolled, false) = f.rolled_was)
              or (not e.record_only and e.deduct_month = v_month and coalesce(e.rolled, false) = (substr(f.incurred_on, 1, 7) < v_month)));
  if bad is not null then raise exception '0446: the bills are not as checked on 4 Dec 2026: %', bad; end if;

  -- A bill as it was has one owner line, its O2 charge: the whole bill on the unit's owner, open, dated 1 Nov 2026, on no
  -- statement, for the days outside the contract. A bill already back on Utilities has none.
  select string_agg(f.id, ', ') into bad
    from f0446 f join expenses e on e.id = f.id
   where (e.record_only
          and ((select count(*) from owner_adjustments a where a.expense_id = f.id) <> 1
               or not exists (select 1 from owner_adjustments a
                               where a.id = f.o2_id and a.expense_id = f.id and a.kind = 'charge' and a.amount = -f.amount
                                 and a.owner_id = f.owner_id and a.unit_id = f.unit_id and a.state = 'open'
                                 and a.occurred_on::text = '2026-11-01' and a.statement_id is null
                                 and a.description like '%days outside the contract')))
      or (not e.record_only and exists (select 1 from owner_adjustments a where a.expense_id = f.id or a.id = f.o2_id));
  if bad is not null then raise exception '0446: the owner lines are not as checked on 4 Dec 2026: %', bad; end if;

  -- Each unit's contract covers every day of its bills now (the reason for this fix).
  select string_agg(f.unit_code || ' ' || f.period_from || '..' || f.period_to, ', ') into bad
    from f0446 f
   where not exists (select 1 from owner_contracts c
                      where c.unit_id = f.unit_id and c.starts_on::text <= f.period_from and (c.ends_on is null or c.ends_on::text >= f.period_to));
  if bad is not null then raise exception '0446: no contract covers these bills: %', bad; end if;

  -- November 2026 not final for any of the four owners; no November 2026 utilities or O2 lock on the four units; no lock
  -- keeps a bill or an O2 line.
  select string_agg(s.id || ' (' || s.state || ')', ', ') into bad
    from owner_statements s
   where s.owner_id in (select f.owner_id from f0446 f) and substr(s.period_start::text, 1, 7) = v_month
     and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0446: November 2026 is final for an owner now: %', bad; end if;
  select string_agg(k.id || ' (' || k.stage || ')', ', ') into bad
    from owner_report_locks k
   where k.unit_id in (select f.unit_id from f0446 f) and k.month = v_month and k.stage in ('utilities', 'o2');
  if bad is not null then raise exception '0446: November 2026 utilities or O2 is locked on a unit now: %', bad; end if;
  select string_agg(k.id || ' keeps ' || f.id, ', ') into bad
    from f0446 f join owner_report_locks k
      on k.frozen->'costs' @> jsonb_build_array(jsonb_build_object('id', f.id))
      or k.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', f.o2_id));
  if bad is not null then raise exception '0446: a lock keeps a bill or its O2 line: %', bad; end if;

  if not exists (select 1 from expenses e join f0446 f on f.id = e.id where e.record_only) then
    raise notice '0446: already applied: nothing to do';
    return;
  end if;

  delete from owner_adjustments a
   using f0446 f
   where a.id = f.o2_id and a.expense_id = f.id and a.kind = 'charge';
  update expenses e
     set record_only = false, deduct_month = v_month, rolled = (substr(f.incurred_on, 1, 7) < v_month)
    from f0446 f
   where e.id = f.id and e.record_only;

  -- As meant: the nine on Utilities in November 2026, the three October water bills late there, the amounts as they were,
  -- and no owner line left on any of them.
  if exists (select 1 from f0446 f join expenses e on e.id = f.id
              where e.record_only or e.deduct_month <> v_month or coalesce(e.rolled, false) <> (substr(f.incurred_on, 1, 7) < v_month)
                 or e.amount <> f.amount or e.charge_to <> 'owner')
     or exists (select 1 from owner_adjustments a join f0446 f on a.expense_id = f.id or a.id = f.o2_id) then
    raise exception '0446: the bills are not as meant after the change';
  end if;
  raise notice '0446: the nine bills are on Utilities in November 2026, and their O2 lines are gone';
end $$;
