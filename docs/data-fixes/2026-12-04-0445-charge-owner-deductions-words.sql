-- APPLIED to production on 4 Dec 2026 (16:48 Malaysian time) as migration 0445 (migrate-production.yml, --only=0445),
-- two minutes after 0444 (--only=0444, the trigger function), which stays in migrations-pg.
-- Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row.
-- Checked after: the four deductions say "Additional Deduction", at the same amounts (MK2-27-16 RM 600.00, 240.00 and
-- 360.00 on HPV-2611-028; D-18-03 RM 360.00 on TC-API-2611-109), dates and references, deducted in November 2026, none
-- late; MK2-27-16's November 2026 Add. ded. lock keeps the same three in the same order, at the same amounts, all ten
-- fields, saying it too, locked as before (YUAN MIN, 4 Dec 2026); the four Charge owner deductions still come to
-- RM 1,560.00; November 2026 is still provisional for both owners. From 0444 on, a new deduction says it as made.
--
-- 0445_charge_owner_deductions_words: the four additional deductions Charge owner made on 4 Dec 2026, before 0444, say
-- only "Additional Deduction" too, as 0444 writes a deduction from now on (chew, 4 Dec 2026: "O2可以list， deduction
-- 不要detail"; asked whether these four change as well, three of them kept by an Add. ded. lock: "一起改").
--
--   expense                                unit       RM      its words until now
--   a2fef03a-d6b0-4962-bfcf-dfbd74440287   MK2-27-16  600.00  CHEMICAL SERVICING WORK - 5 UNIT (HPV-2611-028)
--   fd4d1c04-6bef-495d-8e93-e173aac72fbc   MK2-27-16  240.00  MULTIPLE FLUSHING OF PVC DRAINAGE PATH VIA GAS PRESSURE - 3 UNIT (HPV-2611-028)
--   beddfbf8-788a-4284-bfcb-1c1ea7d7be04   MK2-27-16  360.00  TOP UP R32 GAS COOLANT TYPE TO FULL - 3 UNIT (HPV-2611-028)
--   3de58af3-7369-4fe4-bfcd-830cae440606   D-18-03    360.00  SERVICE A/C 1HP X3 @120 (TC-API-2611-109)
--
-- The three on MK2-27-16 are kept by its November 2026 Add. ded. lock (lock-1cf769d4-4442-4bcc-88d3-ce7c40b0b88b, locked
-- by YUAN MIN on 4 Dec 2026). A statement takes a locked month's costs from what the lock froze, so the words change in
-- the lock's three copies too. Only the words: the amounts, dates, months, references and the rest of the lock stay as
-- they are, so nothing is carried to a later month (a lock's late difference is a difference of amounts). The expenses
-- trigger (pos.expenses_deduct_month) moves a cost's month only when its date, month, unit, payer or record-only flag
-- changes, so it leaves these where they are.
-- Checked on 4 Dec 2026 (production, read only): the four as above, maintenance, owner pays, dated 2 Nov (6 Nov for
-- D-18-03) and deducted in November 2026, not late; each Charge owner's (scm.ledger_owner_charges: a deduction of the same
-- amount on the same unit); the lock keeps exactly the three, and no other lock keeps any of the four; November 2026 is
-- provisional for both owners (Make final rebuilds a statement, so a draft takes the new words then). Each check below
-- stops the migration if that changed. Running it again changes nothing. An empty database (a check copy) is left alone.
--
-- REVERSAL (data only, while November 2026 is not final for these owners): the old words back, in pos.expenses and in
-- the lock's copies:
--   create temp table f0445_back (id text primary key, was text not null) on commit drop;
--   insert into f0445_back values
--     ('a2fef03a-d6b0-4962-bfcf-dfbd74440287', 'CHEMICAL SERVICING WORK - 5 UNIT (HPV-2611-028)'),
--     ('fd4d1c04-6bef-495d-8e93-e173aac72fbc', 'MULTIPLE FLUSHING OF PVC DRAINAGE PATH VIA GAS PRESSURE - 3 UNIT (HPV-2611-028)'),
--     ('beddfbf8-788a-4284-bfcb-1c1ea7d7be04', 'TOP UP R32 GAS COOLANT TYPE TO FULL - 3 UNIT (HPV-2611-028)'),
--     ('3de58af3-7369-4fe4-bfcd-830cae440606', 'SERVICE A/C 1HP X3 @120 (TC-API-2611-109)');
--   update pos.expenses e set description = b.was from f0445_back b where e.id = b.id;
--   update pos.owner_report_locks k set frozen = jsonb_set(k.frozen, '{costs}', (
--       select jsonb_agg(coalesce((select jsonb_set(x, '{description}', to_jsonb(b.was)) from f0445_back b where b.id = x->>'id'), x) order by n)
--         from jsonb_array_elements(k.frozen->'costs') with ordinality as t(x, n)))
--    where k.id = 'lock-1cf769d4-4442-4bcc-88d3-ce7c40b0b88b';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0445, dry run first; after
-- 0444, so these read as the deductions 0444 makes.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table f0445 (id text primary key, unit_id text not null, unit_code text not null, owner_id text not null,
                         amount int not null, incurred_on text not null, was text not null, kept boolean not null) on commit drop;
insert into f0445 values
  ('a2fef03a-d6b0-4962-bfcf-dfbd74440287', 'hp-unit-691aac0b7c036403933e82ee', 'MK2-27-16', 'wb-owner-3f1cdef2ba9911ae', 60000, '2026-11-02',
   'CHEMICAL SERVICING WORK - 5 UNIT (HPV-2611-028)', true),
  ('fd4d1c04-6bef-495d-8e93-e173aac72fbc', 'hp-unit-691aac0b7c036403933e82ee', 'MK2-27-16', 'wb-owner-3f1cdef2ba9911ae', 24000, '2026-11-02',
   'MULTIPLE FLUSHING OF PVC DRAINAGE PATH VIA GAS PRESSURE - 3 UNIT (HPV-2611-028)', true),
  ('beddfbf8-788a-4284-bfcb-1c1ea7d7be04', 'hp-unit-691aac0b7c036403933e82ee', 'MK2-27-16', 'wb-owner-3f1cdef2ba9911ae', 36000, '2026-11-02',
   'TOP UP R32 GAS COOLANT TYPE TO FULL - 3 UNIT (HPV-2611-028)', true),
  ('3de58af3-7369-4fe4-bfcd-830cae440606', 'hp-unit-691ae9267c0364039382b688', 'D-18-03', 'wb-owner-e546b2ddca2c15e2', 36000, '2026-11-06',
   'SERVICE A/C 1HP X3 @120 (TC-API-2611-109)', false);

do $$
declare
  v_lock constant text := 'lock-1cf769d4-4442-4bcc-88d3-ce7c40b0b88b';
  v_lock_unit constant text := 'hp-unit-691aac0b7c036403933e82ee';
  v_words constant text := 'Additional Deduction';
  bad text;
begin
  if not exists (select 1 from expenses e join f0445 f on f.id = e.id) then
    raise notice '0445: none of the four deductions here (an empty database): nothing to do';
    return;
  end if;

  -- The four as Charge owner made them; their words as they were, or already "Additional Deduction".
  select string_agg(f.id || coalesce(' (' || coalesce(nullif(u.unit_code, ''), u.unit_number, '-') || ', owner ' || coalesce(u.owner_id, '-')
                    || ', ' || e.amount || ', ' || coalesce(e.category, '-') || ', ' || coalesce(e.charge_to, '-') || ', ' || coalesce(e.incurred_on, '-')
                    || ', deducted ' || coalesce(e.deduct_month, '-') || case when e.rolled then ', late' else '' end
                    || case when e.record_only then ', record only' else '' end || ', ' || coalesce(e.description, '-') || ')', ' (not there)'), '; ')
    into bad
    from f0445 f left join expenses e on e.id = f.id left join units u on u.id = e.unit_id
   where e.id is null or e.unit_id is distinct from f.unit_id or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code
      or u.owner_id is distinct from f.owner_id or e.amount is distinct from f.amount or e.category is distinct from 'maintenance'
      or e.charge_to is distinct from 'owner' or e.record_only is not false or e.incurred_on is distinct from f.incurred_on
      or e.deduct_month is distinct from '2026-11' or e.rolled is not false
      or e.description is null or e.description not in (f.was, v_words);
  if bad is not null then raise exception '0445: the deductions are not as checked on 4 Dec 2026: %', bad; end if;

  -- Each Charge owner's: a deduction of the same amount on the same unit (0440).
  select string_agg(f.id, ', ') into bad
    from f0445 f
   where not exists (select 1 from scm.ledger_owner_charges c
                      where c.expense_id = f.id and c.unit_id = f.unit_id and c.amount_sen = f.amount and c.placement = 'deduction');
  if bad is not null then raise exception '0445: not Charge owner''s deductions as checked on 4 Dec 2026: %', bad; end if;

  -- November 2026 not final for either owner.
  select string_agg(s.id || ' (' || s.state || ')', ', ') into bad
    from owner_statements s
   where s.owner_id in (select f.owner_id from f0445 f) and substr(s.period_start::text, 1, 7) = '2026-11'
     and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0445: November 2026 is final for the owner now: %', bad; end if;

  -- MK2-27-16's November 2026 Add. ded. lock keeps exactly the three, at the same amounts, their words as they were or
  -- already "Additional Deduction"; and no other lock keeps any of the four.
  if not exists (select 1 from owner_report_locks k
                  where k.id = v_lock and k.unit_id = v_lock_unit and k.stage = 'additional' and k.month = '2026-11'
                    and jsonb_typeof(k.frozen->'costs') = 'array') then
    raise exception '0445: MK2-27-16''s November 2026 Add. ded. lock % is not there as checked on 4 Dec 2026', v_lock;
  end if;
  select string_agg(coalesce(x->>'id', '?') || ' (' || coalesce(x->>'amount', '-') || ', ' || coalesce(x->>'description', '-') || ')', '; ') into bad
    from owner_report_locks k cross join jsonb_array_elements(k.frozen->'costs') x
    left join f0445 f on f.id = x->>'id' and f.kept
   where k.id = v_lock
     and (f.id is null or x->>'amount' is distinct from f.amount::text or coalesce(x->>'description', '') not in (f.was, v_words));
  if bad is not null then raise exception '0445: the lock keeps other costs than the three, or keeps them otherwise: %', bad; end if;
  if (select count(*) from owner_report_locks k cross join jsonb_array_elements(k.frozen->'costs') x where k.id = v_lock)
     <> (select count(*) from f0445 where kept) then
    raise exception '0445: the lock does not keep the three as checked on 4 Dec 2026';
  end if;
  select string_agg(k.id || ' keeps ' || f.id, ', ') into bad
    from f0445 f join owner_report_locks k on k.frozen->'costs' @> jsonb_build_array(jsonb_build_object('id', f.id))
   where k.id <> v_lock or not f.kept;
  if bad is not null then raise exception '0445: another lock keeps one of them: %', bad; end if;

  if not exists (select 1 from expenses e join f0445 f on f.id = e.id where e.description <> v_words)
     and not exists (select 1 from owner_report_locks k cross join jsonb_array_elements(k.frozen->'costs') x
                      where k.id = v_lock and x->>'description' is distinct from v_words) then
    raise notice '0445: already applied: nothing to do';
    return;
  end if;

  update expenses e set description = v_words from f0445 f where e.id = f.id and e.description is distinct from v_words;
  -- The lock's copies, in their order; only their description changes.
  update owner_report_locks k
     set frozen = jsonb_set(k.frozen, '{costs}', (
           select jsonb_agg(case when x->>'id' in (select f.id from f0445 f where f.kept)
                                 then jsonb_set(x, '{description}', to_jsonb(v_words)) else x end order by n)
             from jsonb_array_elements(k.frozen->'costs') with ordinality as t(x, n)))
   where k.id = v_lock;

  -- As meant: the words changed in both places, the amounts and months did not.
  if exists (select 1 from expenses e join f0445 f on f.id = e.id
              where e.description <> v_words or e.amount <> f.amount or e.deduct_month <> '2026-11' or e.rolled) then
    raise exception '0445: the deductions are not as meant after the change';
  end if;
  if exists (select 1 from owner_report_locks k cross join jsonb_array_elements(k.frozen->'costs') x
               join f0445 f on f.id = x->>'id'
              where k.id = v_lock and (x->>'description' <> v_words or x->>'amount' <> f.amount::text)) then
    raise exception '0445: the lock''s copies are not as meant after the change';
  end if;
  raise notice '0445: the four deductions say "%" now, three of them in lock %', v_words, v_lock;
end $$;
