-- APPLIED to production on 28 Dec 2026 (21:23 Malaysian time) as migration 0561_whole_unit_rent_once (migrate-production.yml,
-- --only=0561_whole_unit_rent_once, the dry run first), after #2150 was merged. Kept here, not in migrations-pg: a one-off
-- change of production rows; public.pos_migrations keeps its row. The run ended green: the whole unit's contract ends on
-- 31 Oct 2026, the final statement is without its line and its row, its six November locks are gone, and eight history lines
-- keep what was there. November was recorded in the books again at 21:25: the invoice has the same number and day, without
-- the line. Checked the same evening (read only): December's ledger is lower by that rent alone, October and November are as
-- they were, and the Unit report has the halves alone.
-- 0561_whole_unit_rent_once: a unit let in two halves has its rent counted twice for its owner from November 2026: on each
-- half, by the half's own contract, and again on the whole unit, which still has its own contract for the same rent.
-- chew, 28 Dec 2026, on the whole unit's rent: "拿掉" (take it away). The halves stay as they are.
--
-- What changes:
--   1. The whole unit's contract ends on 31 Oct 2026, not renewed (0450c), so it has no rent from November. The halves'
--      contracts, whose rents add up to it, go on. History: contract.update.
--   2. The owner's November statement, final and never sent, loses the whole unit's rent line and its row. Its gross and
--      what it pays go down by that rent. It stays final, with the days it was made and made final. History: statement.update.
--   3. The whole unit's six November locks go: Revenue, which keeps that rent, and five that keep nothing. Left there, the
--      rent would come off once more, as a late change on December. History: owner_report.unlock, one each.
-- What does not:
--   October: final, and left as it is. The contract still covers all of it, so the Unit report says the same.
--   December: the owner's draft was made before the contract's change, so it has to be made again before it can be final,
--     and is then without the whole unit.
--   The books: the invoice for November's long-term rents keeps the whole unit's line until the month is recorded again
--     (Unit report, November, Record in the books). The invoice keeps its number; its entry is taken back on its own day
--     and booked again without the line.
--
-- It stops, and nothing changes, unless all is as it was on 28 Dec 2026: the statement as made final on 9 Dec 2026, with no
-- payout, document or change since; one rent line and one row of the whole unit, for the rent on its contract, which is
-- what the two halves pay together; the six locks, with nothing posted from them; and no voucher that pays that rent.
-- Taken away already, or an empty database: nothing to do.
--
-- REVERSAL: none automatic. The history lines ("Data fix 0561") keep what was there: when the contract ended, a full copy
-- of the statement, the line and the row, and each lock.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0561_whole_unit_rent_once, the
--   dry run first; then Record in the books on November's Unit report.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  -- The owner's November statement; the whole unit, by the md5 of its id.
  sid constant text := '228d6a5f-d062-4b1c-ab14-72a3554f433b';
  unit_md5 constant text := '6604a91f9623b875bdadefbf0ca265b6';
  reason constant text := 'The two halves have the rent, each by its own contract; the whole unit''s line counted it again';
  stamp constant text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  c record;
  s record;
  k record;
  whole text;
  rent bigint;
  kept jsonb;
  copy jsonb;
  n int;
  same int;
  total bigint;
begin
  select u.id into whole from units u where md5(u.id) = unit_md5;
  if not found then
    raise notice '0561: the unit is not here (an empty database): nothing to do';
    return;
  end if;
  select oc.* into c from owner_contracts oc join units u on u.contract_id = oc.id where u.id = whole for update of oc;
  if left(c.ends_on, 10) = '2026-10-31' and c.not_renewed = 1
     and not exists (select 1 from statement_lines l where l.statement_id = sid and l.unit_id = whole)
     and not exists (select 1 from statement_units r where r.statement_id = sid and r.unit_id = whole)
     and not exists (select 1 from owner_report_locks l where l.unit_id = whole and l.month = '2026-11') then
    raise notice '0561: taken away already: nothing to do';
    return;
  end if;

  -- The whole unit's contract: a long-term let that runs through these months; no other unit is on it.
  if c.id is null or c.unit_id is distinct from whole or c.contract_code is distinct from 'LT' or c.revenue_model is distinct from 'long_term'
     or coalesce(c.grr_amount, 0) <= 0 or coalesce(c.not_renewed, 0) <> 0
     or coalesce(left(c.starts_on, 10), '9999') > '2026-10-01' or coalesce(left(c.ends_on, 10), '') < '2027-01-01'
     or exists (select 1 from units u where u.contract_id = c.id and u.id <> whole) then
    raise exception '0561: the whole unit''s contract is not as seen on 28 Dec 2026. Nothing changed.';
  end if;
  rent := c.grr_amount;

  -- The statement, as made final on 9 Dec 2026, and its lines and rows add up to it.
  select os.* into s from owner_statements os where os.id = sid for update;
  if s.id is null or s.owner_id is distinct from c.owner_id or s.state is distinct from 'finalised' or s.sent_at is not null
     or s.source is distinct from 'generated' or left(s.period_start::text, 10) is distinct from '2026-11-01'
     or s.generated_at::text is distinct from '2026-12-09T11:07:06.147Z' or s.finalised_at::text is distinct from '2026-12-09T11:07:07.417Z'
     or s.net_payout is distinct from (select sum(l.amount) from statement_lines l where l.statement_id = sid)
     or s.net_payout is distinct from (select sum(r.net_payout) from statement_units r where r.statement_id = sid)
     or s.gross_booking_value is distinct from (select sum(l.amount) from statement_lines l where l.statement_id = sid and l.line_type = 'gross') then
    raise exception '0561: the November statement is not as seen on 28 Dec 2026. Nothing changed.';
  end if;
  if (select count(*) from statement_lines l where l.statement_id = sid and l.unit_id = whole) <> 1
     or not exists (select 1 from statement_lines l where l.statement_id = sid and l.unit_id = whole and l.line_type = 'gross' and l.category = 'long_term_rent' and l.amount = rent)
     or (select count(*) from statement_units r where r.statement_id = sid and r.unit_id = whole) <> 1
     or not exists (select 1 from statement_units r where r.statement_id = sid and r.unit_id = whole and r.gross_income = rent and r.net_payout = rent and r.adjustments_total = 0) then
    raise exception '0561: the whole unit does not have one line and one row of its rent on the November statement. Nothing changed.';
  end if;

  -- The two halves: the statement's other units, let for the same time, for the same rent together.
  select count(*), sum(h.grr_amount) into n, total
    from statement_units r
    join units u on u.id = r.unit_id and u.owner_id = c.owner_id and u.property_id = (select w.property_id from units w where w.id = whole)
    join owner_contracts h on h.id = u.contract_id and h.revenue_model = 'long_term' and coalesce(h.not_renewed, 0) = 0
     and left(h.starts_on, 10) = left(c.starts_on, 10) and left(h.ends_on, 10) = left(c.ends_on, 10) and h.grr_amount = r.gross_income
   where r.statement_id = sid and r.unit_id <> whole;
  if n <> 2 or total is distinct from rent or (select count(*) from statement_units r where r.statement_id = sid) <> 3 then
    raise exception '0561: the two halves do not have the whole unit''s rent between them. Nothing changed.';
  end if;

  -- Nothing hangs on the final, and no later month of the whole unit is locked or final.
  if exists (select 1 from payouts p where p.statement_id = sid) or exists (select 1 from documents d where d.statement_id = sid)
     or exists (select 1 from owner_adjustments a where a.reference = 'final-unlock:' || sid or (a.unit_id = whole and (a.statement_id = sid or a.occurred_on::text >= '2026-11-01'))) then
    raise exception '0561: the November statement has a payout, a document or a later change, or the whole unit has an O2. Nothing changed.';
  end if;
  if exists (select 1 from owner_report_locks l where l.unit_id = whole and l.month > '2026-11')
     or exists (select 1 from statement_units r join owner_statements os on os.id = r.statement_id
                 where r.unit_id = whole and left(os.period_start::text, 10) > '2026-11-01' and os.state <> 'provisional') then
    raise exception '0561: a month after November is locked or final with the whole unit in it. Nothing changed.';
  end if;

  -- The six locks and what they keep, with nothing posted from them.
  kept := jsonb_build_object('income', jsonb_build_object('rent', jsonb_build_object('rentExact', rent, 'tenancyDays', 30), 'stays', '[]'::jsonb),
    'cleaning', '{"costs": []}'::jsonb, 'utilities', '{"costs": []}'::jsonb, 'additional', '{"costs": []}'::jsonb,
    'misc', '{"misc": {"exact": 0, "amount": 0, "occupancy": 0}}'::jsonb, 'o2', '{"adjustments": []}'::jsonb);
  select count(*), count(*) filter (where l.frozen = kept -> l.stage) into n, same
    from owner_report_locks l where l.unit_id = whole and l.month = '2026-11';
  if n <> 6 or same <> 6 then
    raise exception '0561: the whole unit''s November locks are not as seen on 28 Dec 2026 (% of them, % as seen). Nothing changed.', n, same;
  end if;
  if exists (select 1 from owner_report_locks l
               join (select a.reference from owner_adjustments a union all select v.reference from company_late_changes v) p
                 on p.reference in ('stage-lock:' || l.id, 'stage-lock-carried:' || l.id)
              where l.unit_id = whole and l.month = '2026-11') then
    raise exception '0561: a late change was posted from the whole unit''s November locks. Nothing changed.';
  end if;

  -- In the books: no voucher pays this rent, and the invoice is not paid beyond what is left of it.
  if exists (select 1 from scm.payment_vouchers v join scm.payment_voucher_lines vl on vl.pv_id = v.id
              where v.owner_month = '2026-11' and v.owner_kind = 'LT' and v.status <> 'CANCELLED' and vl.unit_id = whole)
     or exists (select 1 from scm.ap_invoices i
                 where i.owner_month = '2026-11' and i.owner_kind = 'LT' and i.status <> 'CANCELLED' and coalesce(i.paid_sen, 0) > i.total_sen - rent) then
    raise exception '0561: the whole unit''s November rent is paid by a voucher: settle that first. Nothing changed.';
  end if;

  -- 1. The contract.
  update owner_contracts set ends_on = '2026-10-31', not_renewed = 1 where id = c.id;
  insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
    (null, 'Data fix 0561', 'contract.update', 'owner_contracts', c.id,
     jsonb_build_object('endsOn', left(c.ends_on, 10), 'notRenewed', false)::text,
     jsonb_build_object('unitId', whole, 'endsOn', '2026-10-31', 'notRenewed', true, 'reason', reason)::text, 'system', stamp);

  -- 2. The statement. `previous`: the full copy, which History does not show.
  copy := jsonb_build_object('statement', to_jsonb(s),
    'line', (select to_jsonb(l) from statement_lines l where l.statement_id = sid and l.unit_id = whole),
    'unit', (select to_jsonb(r) from statement_units r where r.statement_id = sid and r.unit_id = whole));
  delete from statement_lines where statement_id = sid and unit_id = whole;
  delete from statement_units where statement_id = sid and unit_id = whole;
  update owner_statements set gross_booking_value = gross_booking_value - rent, net_payout = net_payout - rent where id = sid;
  insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
    (null, 'Data fix 0561', 'statement.update', 'owner_statements', sid,
     jsonb_build_object('netPayout', s.net_payout, 'previous', copy)::text,
     jsonb_build_object('netPayout', s.net_payout - rent, 'reason', reason)::text, 'system', stamp);
  if not exists (select 1 from owner_statements os where os.id = sid
                    and os.net_payout = (select sum(l.amount) from statement_lines l where l.statement_id = sid)
                    and os.net_payout = (select sum(r.net_payout) from statement_units r where r.statement_id = sid)
                    and os.gross_booking_value = (select sum(l.amount) from statement_lines l where l.statement_id = sid and l.line_type = 'gross')) then
    raise exception '0561: the November statement would not add up. Nothing changed.';
  end if;

  -- 3. The locks, as Unlock takes each away.
  for k in select l.* from owner_report_locks l where l.unit_id = whole and l.month = '2026-11' order by l.locked_at, l.id loop
    delete from owner_report_locks where id = k.id;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0561', 'owner_report.unlock', 'units', whole, to_jsonb(k)::text,
       jsonb_build_object('month', '2026-11', 'stage', k.stage, 'reason', reason, 'withdrawn', 0, 'carried', 0,
         'company', jsonb_build_object('withdrawn', 0, 'carried', 0))::text, 'system', stamp);
  end loop;
  raise notice '0561: the whole unit''s rent is off November''s statement (1 line, 1 row) with its 6 locks, and its contract ends on 31 Oct 2026';
end $$;
