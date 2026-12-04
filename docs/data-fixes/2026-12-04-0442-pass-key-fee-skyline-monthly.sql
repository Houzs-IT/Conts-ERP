-- APPLIED to production on 4 Dec 2026 (14:19 Malaysian time) as migration 0442 (migrate-production.yml, --only=0442).
-- Kept here, not in migrations-pg: a one-off set-up of production rows; public.pos_migrations keeps its row.
-- Checked after: Star Residences One 1-45-10's pass key fee is RM 20.00, and November 2026 has five pass key charges,
-- pk-0442-*, on 4, 7, 14, 20 and 24 Nov, RM 20.00 each (RM 100.00), owner pays, deducted in November before the split;
-- the Pass key jobs of 14, 20 and 24 Nov carry RM 20.00. Skyline C-10-13 has seven charges of RM 1,000.00,
-- adj-0442-c1013-*, November 2026 to May 2027, and C-12-10 (A) six of RM 2,000.00, adj-0442-c1210a-*, November 2026 to
-- April 2027, all open and after the split; both held debts are settled with their notes. The live unit page of
-- 1-45-10 and the owner pages of both Skyline owners show the November charges.
--
-- REVERSAL (data only, while November 2026 is not final for these owners):
--   delete from pos.expenses where id like 'pk-0442-%';
--   update pos.maintenance_issues set final_amount = 0, billing_date = null
--    where id in ('284b6564-398b-4e1e-9e9b-17e4b07016dd', '310f5794-da88-4ba2-ad97-02767c11f958', 'a54b6622-4f23-431c-84b9-2797d254ba23');
--   update pos.units set pass_key_fee = null where id = 'hp-unit-692e959b437dec03d5695ec3';
--   delete from pos.owner_adjustments where id like 'adj-0442-%';
--   update pos.owner_adjustments set state = 'held', settled_note = null where id in ('wb-debt-skyline-c1013', 'wb-debt-skyline-c1210-a');
--
-- Set up when the pass key fee and "Release, a part each month" go live (chew, 4 Dec 2026). Needs 0441.
--
-- 1. Star Residences One 1-45-10 (hp-unit-692e959b437dec03d5695ec3): its owner pays RM 20 a pass key ("star14510 pass key
--    是有扣owner的， RM 20 per time"), so the unit's pass key fee is RM 20.00; from now a Pass key job marked done charges
--    it. Pass key jobs only started on 10 Nov, so November is charged by check-in ("第一个月（11 月）可能会根据 check in
--    来算"): 5 check-ins, RM 100.00, each an owner charge 'other' "Pass key" dated its check-in day, deducted in November
--    with the Additional Deduction, the booking code as reference:
--       4 Nov  HMWE2TMRKH  no Pass key job (before the jobs started)
--       7 Nov  HMKXF4A89Z  no Pass key job
--      14 Nov  HMB5PAQ8A2  Pass key job 284b6564, done 18 Nov
--      20 Nov  HMTX9WQEK2  Pass key job 310f5794, done 24 Nov
--      24 Nov  HMEJTHYDWM  Pass key job a54b6622, done 24 Nov
--    15 Nov HMCFFARQDF was cancelled: no charge. The three done jobs carry their charge as Pass key done now writes it
--    (linked to the job; the job's final amount RM 20.00, owner pays, billed on the check-in day), so marking one done
--    again never charges twice.
-- 2. Skyline's renovation balances, deducted after GRR ("after grr"; "C1013 扣rm 1000 - 10 月balance renovation 是RM7000 /
--    C1210 扣rm2000- 10 月balance renovation 是RM12000"): the debts held from the owner workbook are released a part each
--    month from November, as "Release, a part each month" does (functions/api/owners/[id]/adjustments/[adjId].ts):
--      C-10-13      wb-debt-skyline-c1013     RM 7,000.00 at RM 1,000.00 a month, November 2026 to May 2027: 7 charges
--      C-12-10 (A)  wb-debt-skyline-c1210-a   RM 12,000.00 at RM 2,000.00 a month, November 2026 to April 2027: 6 charges
--    each an open charge to the owner "RENOVATION BALANCE DEDUCTION (i of n)" (the workbook's words for the September and
--    October deductions) dated the month's first day; the held debts are settled, the note saying where they went.
-- November's owner statements of the three owners are drafts generated on 13 Nov: regenerate them to take all this.
-- Checked on 4 Dec 2026 (production, read only): no November pass key charge, lock or final statement on these units or
-- owners; both debts held at those amounts; the stays and jobs as above. Each check below stops the migration if that
-- changed. Running it again changes nothing. An empty database (a check copy) is left alone.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0442, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table f0442_pass_keys (id text primary key, day text not null, code text not null, stay_id text not null, job_id text) on commit drop;
insert into f0442_pass_keys values
  ('pk-0442-1-45-10-2026-11-04', '2026-11-04', 'HMWE2TMRKH', 'hp-res-2XXGZAAZH', null),
  ('pk-0442-1-45-10-2026-11-07', '2026-11-07', 'HMKXF4A89Z', 'hp-res-R8J8G5NLE', null),
  ('pk-0442-1-45-10-2026-11-14', '2026-11-14', 'HMB5PAQ8A2', 'hp-res-CQ2NIVY5Q', '284b6564-398b-4e1e-9e9b-17e4b07016dd'),
  ('pk-0442-1-45-10-2026-11-20', '2026-11-20', 'HMTX9WQEK2', 'hp-res-9V7RGSN58', '310f5794-da88-4ba2-ad97-02767c11f958'),
  ('pk-0442-1-45-10-2026-11-24', '2026-11-24', 'HMEJTHYDWM', 'hp-res-V91Q8KRNP', 'a54b6622-4f23-431c-84b9-2797d254ba23');

create temp table f0442_debts (id text primary key, tag text not null, unit_id text not null, unit_code text not null, owner_id text not null,
                               total int not null, monthly int not null, parts int not null, last_month text not null, note text not null) on commit drop;
insert into f0442_debts values
  ('wb-debt-skyline-c1013', 'c1013', 'hp-unit-6a686a1561e7fb03c5ba6ec4', 'C-10-13', 'wb-owner-01eee1f76a4b9d42', 700000, 100000, 7, '2027-05',
   'Deducted monthly, November 2026 to May 2027: 7 charges of RM 1,000.00.'),
  ('wb-debt-skyline-c1210-a', 'c1210a', 'hp-unit-6a45ef174367b003d9034e10', 'C-12-10 (A)', 'wb-owner-0e0462684b82fe88', 1200000, 200000, 6, '2027-04',
   'Deducted monthly, November 2026 to April 2027: 6 charges of RM 2,000.00.');

-- The charges, one a month from November 2026: adj-0442-<tag>-<i>.
create temp table f0442_parts on commit drop as
  select 'adj-0442-' || d.tag || '-' || i as id, d.id as debt_id, d.unit_id, d.owner_id,
         -d.monthly as amount, 'RENOVATION BALANCE DEDUCTION (' || i || ' of ' || d.parts || ')' as description,
         to_char(date '2026-11-01' + make_interval(months => i - 1), 'YYYY-MM') as month
    from f0442_debts d cross join generate_series(1, d.parts) i;

do $$
declare
  v_unit constant text := 'hp-unit-692e959b437dec03d5695ec3';
  v_owner constant text := 'wb-owner-91981102bdf0502b';
  v_fee constant int := 2000;
  stamp constant text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  bad text;
  pass_keys_done boolean;
  debts_done boolean;
begin
  if not exists (select 1 from units where id = v_unit) then
    raise notice '0442: unit % not here (an empty database): nothing to do', v_unit;
    return;
  end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'pos' and table_name = 'units' and column_name = 'pass_key_fee') then
    raise exception '0442: units.pass_key_fee is missing: apply 0441 first';
  end if;

  -- Already applied: the unit's fee, the five charges and the job links, both debts split. Then nothing to do.
  pass_keys_done := coalesce((select pass_key_fee from units where id = v_unit) = v_fee, false)
    and (select count(*) from expenses e join f0442_pass_keys f on f.id = e.id
          where e.unit_id = v_unit and e.category = 'other' and e.description = 'Pass key' and e.amount = v_fee and e.charge_to = 'owner'
            and not e.record_only and e.incurred_on = f.day and e.deduct_month = '2026-11' and e.reference = f.code
            and e.maintenance_id is not distinct from f.job_id) = 5;
  debts_done := (select count(*) from owner_adjustments a join f0442_debts d on d.id = a.id where a.state = 'settled' and a.settled_note = d.note) = 2
    and (select count(*) from owner_adjustments a join f0442_parts p on p.id = a.id) = 13;
  if pass_keys_done and debts_done then
    raise notice '0442: already applied: nothing to do';
    return;
  end if;
  if pass_keys_done or debts_done or exists (select 1 from expenses where id like 'pk-0442-%') or exists (select 1 from owner_adjustments where id like 'adj-0442-%') then
    raise exception '0442: partly there (pass keys %, debts %): not as planned', pass_keys_done, debts_done;
  end if;

  ---------- 1. the pass key fee of 1-45-10 and its November check-ins ----------
  if not exists (select 1 from units u join properties p on p.id = u.property_id
                  where u.id = v_unit and coalesce(nullif(u.unit_code, ''), u.unit_number) = '1-45-10' and p.name = 'Star Residences One'
                    and u.owner_id = v_owner and p.needs_pass_key is true) then
    raise exception '0442: % is no longer Star Residences One 1-45-10 of owner % in a building that needs pass keys', v_unit, v_owner;
  end if;
  -- Its fee not set yet, or set to RM 20.00 on the unit already.
  select string_agg(u.pass_key_fee::text, ', ') into bad from units u where u.id = v_unit and u.pass_key_fee is distinct from v_fee and u.pass_key_fee is not null;
  if bad is not null then raise exception '0442: 1-45-10 has another pass key fee now (% sen)', bad; end if;

  -- The stays as found on 4 Dec 2026.
  select string_agg(f.code || coalesce(' (' || r.state || ', unit ' || r.unit_id || ', in ' || left(r.check_in::text, 10) || ', ' || coalesce(r.external_ref, '-') || ')', ' (not there)'), ', ')
    into bad
    from f0442_pass_keys f left join reservations r on r.id = f.stay_id
   where r.id is null or r.unit_id <> v_unit or r.external_ref is distinct from f.code or left(r.check_in::text, 10) <> f.day
      or r.state not in ('confirmed', 'checked_in', 'checked_out') or r.channel = 'owner_stay';
  if bad is not null then raise exception '0442: the November stays of 1-45-10 are not as checked on 4 Dec 2026: %', bad; end if;

  -- The three Pass key jobs: done, with a photo, owner pays, no charge yet; and no job for 4 and 7 Nov.
  select string_agg(f.job_id || coalesce(' (' || m.state || ', ' || coalesce(m.job_type, '-') || ', due ' || coalesce(m.due_on, '-') || ', pays ' || m.charge_to
                    || ', stay ' || coalesce(m.reservation_id, '-') || ')', ' (not there)'), ', ')
    into bad
    from f0442_pass_keys f left join maintenance_issues m on m.id = f.job_id
   where f.job_id is not null
     and (m.id is null or m.unit_id <> v_unit or m.job_type is distinct from 'pass_key' or m.state <> 'resolved' or m.due_on is distinct from f.day
          or m.reservation_id is distinct from f.stay_id or m.charge_to <> 'owner'
          or not exists (select 1 from documents d where d.maintenance_id = m.id and d.kind in ('photo', 'video')));
  if bad is not null then raise exception '0442: the Pass key jobs are not as checked on 4 Dec 2026: %', bad; end if;
  select string_agg(m.id || ' (' || m.state || ', stay ' || m.reservation_id || ')', ', ') into bad
    from maintenance_issues m join f0442_pass_keys f on f.stay_id = m.reservation_id
   where f.job_id is null and m.job_type = 'pass_key';
  if bad is not null then raise exception '0442: a Pass key job is there now for 4 or 7 Nov: %', bad; end if;
  select string_agg(e.id || ' (' || coalesce(e.description, '-') || ', ' || e.amount || ')', ', ') into bad
    from expenses e join f0442_pass_keys f on f.job_id = e.maintenance_id;
  if bad is not null then raise exception '0442: a Pass key job already has a cost: %', bad; end if;

  -- No pass key charge for November yet.
  select string_agg(e.id || ' (' || e.description || ', ' || e.incurred_on || ', ' || e.amount || ')', ', ') into bad
    from expenses e
   where e.unit_id = v_unit and e.description ~* 'pass ?key' and (left(e.incurred_on, 7) = '2026-11' or e.deduct_month = '2026-11');
  if bad is not null then raise exception '0442: 1-45-10 has a pass key charge for November now: %', bad; end if;

  -- November still open for the unit's Additional Deduction: no lock, no final statement for its owner.
  if exists (select 1 from owner_report_locks l where l.unit_id = v_unit and l.month = '2026-11' and l.stage = 'additional') then
    raise exception '0442: November Additional deductions are locked for 1-45-10 (unlock them first)';
  end if;
  select string_agg(s.state, ', ') into bad from owner_statements s
   where s.owner_id = v_owner and s.period_start = '2026-11-01' and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0442: November is final for the owner of 1-45-10 (%)', bad; end if;

  ---------- 2. the Skyline debts ----------
  select string_agg(d.id || coalesce(' (' || a.kind || ', ' || a.amount || ', ' || a.state || ', unit ' || coalesce(a.unit_id, '-') || ', owner ' || a.owner_id
                    || coalesce(', on statement ' || a.statement_id, '') || ')', ' (not there)'), ', ')
    into bad
    from f0442_debts d left join owner_adjustments a on a.id = d.id
   where a.id is null or a.kind <> 'opening_debt' or a.amount <> -d.total or a.state <> 'held' or a.unit_id is distinct from d.unit_id
      or a.owner_id <> d.owner_id or a.statement_id is not null;
  if bad is not null then raise exception '0442: the Skyline debts are not as checked on 4 Dec 2026: %', bad; end if;
  select string_agg(d.unit_code || ' is ' || coalesce(nullif(u.unit_code, ''), u.unit_number), ', ') into bad
    from f0442_debts d join units u on u.id = d.unit_id where coalesce(nullif(u.unit_code, ''), u.unit_number) <> d.unit_code or u.owner_id <> d.owner_id;
  if bad is not null then raise exception '0442: the Skyline units changed: %', bad; end if;
  if (select sum(-p.amount) from f0442_parts p where p.debt_id = 'wb-debt-skyline-c1013') <> 700000
     or (select sum(-p.amount) from f0442_parts p where p.debt_id = 'wb-debt-skyline-c1210-a') <> 1200000
     or (select max(p.month) from f0442_parts p where p.debt_id = 'wb-debt-skyline-c1013') <> '2027-05'
     or (select max(p.month) from f0442_parts p where p.debt_id = 'wb-debt-skyline-c1210-a') <> '2027-04' then
    raise exception '0442: the monthly charges do not add up to the debts';
  end if;

  -- Every month of the charges still open for them: no final statement for the owner, no O2 lock on the unit.
  select string_agg(distinct p.month || ' ' || s.state, ', ') into bad
    from f0442_parts p join owner_statements s on s.owner_id = p.owner_id and s.period_start = p.month || '-01' and s.state in ('finalised', 'sent', 'paid');
  if bad is not null then raise exception '0442: a month of the Skyline charges is final: %', bad; end if;
  select string_agg(distinct l.month || ' ' || l.unit_id, ', ') into bad
    from f0442_parts p join owner_report_locks l on l.unit_id = p.unit_id and l.month = p.month and l.stage = 'o2';
  if bad is not null then raise exception '0442: a month of the Skyline charges has its O2 locked: %', bad; end if;

  ---------- the changes ----------
  update units set pass_key_fee = v_fee, updated_at = stamp where id = v_unit and pass_key_fee is distinct from v_fee;

  insert into expenses (id, unit_id, maintenance_id, category, description, amount, currency, incurred_on, deduct_month, rolled,
                        record_only, charge_to, owner_paid, reference, created_at)
  select f.id, v_unit, f.job_id, 'other', 'Pass key', v_fee, 'MYR', f.day, '2026-11', false, false, 'owner', false, f.code, stamp
    from f0442_pass_keys f;

  update maintenance_issues m set final_amount = v_fee, charge_to = 'owner', billing_date = f.day, updated_at = stamp
    from f0442_pass_keys f where m.id = f.job_id;

  insert into owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source, created_by, created_at, updated_at)
  select p.id, p.owner_id, p.unit_id, 'charge', p.amount, p.description, p.month || '-01', null, 'open', 'manual', null, stamp, stamp
    from f0442_parts p;

  update owner_adjustments a set state = 'settled', statement_id = null, settled_note = d.note, updated_at = stamp
    from f0442_debts d where a.id = d.id and a.state = 'held';

  ---------- after ----------
  -- 1-45-10: RM 20.00 a pass key; five charges of RM 20.00 in November, not rolled (the trigger found no lock); the jobs carry them.
  if (select pass_key_fee from units where id = v_unit) <> v_fee
     or (select count(*) from expenses e join f0442_pass_keys f on f.id = e.id
          where e.amount = v_fee and e.deduct_month = '2026-11' and not e.rolled and e.charge_to = 'owner') <> 5
     or (select coalesce(sum(e.amount), 0) from expenses e
          where e.unit_id = v_unit and e.deduct_month = '2026-11' and e.description = 'Pass key' and e.charge_to = 'owner') <> 5 * v_fee
     or (select count(*) from maintenance_issues m join f0442_pass_keys f on f.job_id = m.id
          where m.final_amount = v_fee and m.charge_to = 'owner' and m.billing_date = f.day) <> 3 then
    raise exception '0442: the pass key charges are not as planned';
  end if;
  -- Skyline: 13 open charges adding up to each debt, a month apart from November 2026; the debts settled.
  if (select count(*) from owner_adjustments a join f0442_parts p on p.id = a.id
       where a.state = 'open' and a.kind = 'charge' and a.amount = p.amount and a.occurred_on = p.month || '-01' and a.statement_id is null) <> 13
     or (select coalesce(sum(a.amount), 0) from owner_adjustments a where a.id like 'adj-0442-c1013-%') <> -700000
     or (select coalesce(sum(a.amount), 0) from owner_adjustments a where a.id like 'adj-0442-c1210a-%') <> -1200000
     or (select count(*) from owner_adjustments a join f0442_debts d on d.id = a.id where a.state = 'settled' and a.settled_note = d.note) <> 2 then
    raise exception '0442: the Skyline monthly charges are not as planned';
  end if;
  raise notice '0442: 1-45-10 pass key fee RM 20.00, 5 November charges (RM 100.00); Skyline C-10-13 7 x RM 1,000.00 and C-12-10 (A) 6 x RM 2,000.00 from November 2026';
end $$;
