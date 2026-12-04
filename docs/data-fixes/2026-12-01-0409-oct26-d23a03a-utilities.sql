-- APPLIED to production on 1 Dec 2026 as migration 0409 (migrate-production.yml, --only=0409). Kept here, not in
-- migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. Checked after: D-23A-03A October
-- utilities read electricity RM 17.22 and internet RM 21.31, no water, as the owner workbook; its October utilities were
-- then locked with the other units that match the workbook.

-- 0409_oct26_d23a03a_utilities: one-off data fix, chew 1 Dec 2026 ("可以"), the utility items 0408 left open
-- (reports/owner-report-oct26-utilities-check.xlsx; checked against chew's owner workbook):
--   D-23A-03A  The contract started on 3 Oct 2026. The electricity bill paid in October (HPV-2610-322, RM 172.20, 6 Sep
--              to 5 Oct) is the owner's for 3 Oct to 5 Oct only: RM 17.22, as the workbook. The voucher stays on file,
--              not charged; the owner's part is added. The September water bill (HPV-2610-289, RM 15.32) is before the
--              contract: on file, not charged. The October water bill scanned in November (PRQ-2611-038, RM 17.91) goes
--              on November's statement as a late bill, as 0408 did for the other units.
--   B-32-02    Left as it is: the Jul-Dec 2026 Indah Water bill (RM 90) sits in December and the workbook charged that bill
--              in July, but a credit of RM 90 for it was entered on 30 Nov 2026 (November), so it is charged once already.
-- None of these months is locked for these units. Every row is checked first as it was on 1 Dec 2026, and one that
-- changed stops it all; a row that would land in a locked month stops it all too. On an empty database nothing changes.
-- REVERSAL: delete oct26-wb-d-23a-03a-electricity; be7d7ba1 and 97f336bb back to record_only false with the note taken
-- off their description; ff35bafe back to deduct_month 2026-10, rolled false.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table fix0409 (op text, id text, unit_id text, unit_code text, category text, amount_sen integer, from_month text,
  to_month text, note text) on commit drop;
insert into fix0409 values
  ('record_only', 'be7d7ba1-bc7d-4216-a3e5-e10e013d4fc4', null, 'D-23A-03A', 'electricity', 17220, '2026-10', '2026-10',
   ' (record only: the owner''s part is 3 to 5 Oct, from the contract start on 3 Oct 2026, RM 17.22, as the owner workbook)'),
  ('add', 'oct26-wb-d-23a-03a-electricity', 'hp-unit-6a7d2dc40824e803d789028d', 'D-23A-03A', 'electricity', 1722, null, '2026-10',
   'Electricity, Oct 2026: the owner''s 3 days, 3 to 5 Oct, of the RM 172.20 bill for 6 Sep to 5 Oct (owner workbook)'),
  ('record_only', '97f336bb-b30e-4348-a556-177a51e3b09d', null, 'D-23A-03A', 'water', 1532, '2026-10', '2026-10',
   ' (record only: September, before the contract started on 3 Oct 2026, as the owner workbook)'),
  ('move_nov', 'ff35bafe-2aa1-427a-8dc9-7c4a37e6facd', null, 'D-23A-03A', 'water', 1791, '2026-10', '2026-11', null);

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from fix0409 f join expenses e on e.id = f.id where f.op <> 'add';
  if found_n = 0 then
    raise notice '0409: none of these bills is here (an empty database): nothing to do';
    return;
  end if;
  -- Every row as it was checked on 1 Dec 2026.
  select string_agg(f.op || ' ' || f.id, ', ') into bad
    from fix0409 f left join expenses e on e.id = f.id left join units u on u.id = e.unit_id
   where f.op <> 'add'
     and (e.id is null or u.unit_code <> f.unit_code or e.amount <> f.amount_sen or e.deduct_month <> f.from_month
          or e.charge_to <> 'owner' or e.record_only);
  if bad is not null then raise exception '0409: not as checked on 1 Dec 2026: %', bad; end if;
  select string_agg(f.id, ', ') into bad from fix0409 f
   where f.op = 'add' and (exists (select 1 from expenses e where e.id = f.id) or not exists (select 1 from units u where u.id = f.unit_id));
  if bad is not null then raise exception '0409: already added, or no such unit: %', bad; end if;

  update expenses e set record_only = true, description = e.description || f.note from fix0409 f where f.op = 'record_only' and e.id = f.id;
  update expenses e set deduct_month = f.to_month, rolled = true from fix0409 f where f.op = 'move_nov' and e.id = f.id;
  insert into expenses (id, unit_id, category, description, amount, currency, incurred_on, deduct_month, rolled, record_only, charge_to, created_at)
  select f.id, f.unit_id, f.category, f.note, f.amount_sen, 'MYR', '2026-10-01', f.to_month, false, false, 'owner', stamp
    from fix0409 f where f.op = 'add';

  -- After: every row where it was meant to go (a month locked for the unit rolls a bill on).
  select string_agg(f.op || ' ' || f.id || ' -> ' || coalesce(e.deduct_month, '?'), ', ') into bad
    from fix0409 f left join expenses e on e.id = f.id
   where e.id is null or e.deduct_month <> f.to_month or e.record_only <> (f.op = 'record_only');
  if bad is not null then raise exception '0409: not where it was meant to go (a month is locked): %', bad; end if;
end $$;
