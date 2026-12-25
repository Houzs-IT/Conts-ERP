-- APPLIED to production on 9 Dec 2026 as migration 0460 (migrate-production.yml, --only=0460, the dry run first), after
-- #1651 and #1652 were merged (written as 0459, renumbered: 0459 is maintenance task types). Kept here, not in
-- migrations-pg: a one-off change of production rows; public.pos_migrations keeps its row. It said: "0460: October
-- renovation deductions added: C-12-10 (A) RM 2,000.00, C-10-13 RM 1,000.00". Checked after (live): C-12-10 (A+B)
-- October net payout 1,496.42; C-10-13 1,401.26.
--
-- 0460_october_renovation_o2: one-off data fix, October 2026's renovation balance deductions as finance paid them
-- (finance, 9 Dec 2026: "add the 2000 renovation deduction to october C-12-10"; C-10-13's RM 1,000.00: "Yes, add both").
-- Finance's OIR YTD PACKD statements of 31 Oct 2026 take "RENOVATION BALANCE DEDUCTION" after GRR ("C1013 扣rm 1000 -
-- 10 月balance renovation 是RM7000 / C1210 扣rm2000- 10 月balance renovation 是RM12000"); the ERP's October statements
-- (made here, finalised, no payout: October was paid from the owner workbook) have no O2 line. The balances left after
-- October are 0442's monthly charges from November (C-10-13 7 x RM 1,000.00, C-12-10 (A) 6 x RM 2,000.00), unchanged.
--
--   SKYLINE-C1210(A)  statement 366b7a6f  RENOVATION BALANCE DEDUCTION  -2,000.00  net payout of A 2,084.19 -> 84.19
--   SKYLINE-C1013     statement 7ed207ad  RENOVATION BALANCE DEDUCTION  -1,000.00  net payout 2,401.26 -> 1,401.26
--
-- Each is an owner charge (owner_adjustments, adj-0460-<tag>-oct, dated 1 Oct 2026) held by its October statement, as a
-- generated statement holds the charges it takes, with its O2 line on the statement after the unit's other lines; the
-- unit's net payout and the statement's totals are worked out again from the lines, as 0458 does.
--
-- Pre-checks: both statements finalised, made here, October, no payout; each unit on its statement with no O2 yet and
-- its payout before O2 as on 9 Dec 2026 (after 0458). Already applied: nothing changes. On an empty database nothing
-- changes. One history line per statement ("Data fix 0460", statement.update) with the statement, units and lines before.
--
-- REVERSAL: for each statement, DELETE FROM pos.statement_lines WHERE adjustment_id LIKE 'adj-0460-%'; DELETE FROM
-- pos.owner_adjustments WHERE id LIKE 'adj-0460-%'; then net_payout of the unit back to its payout_before_adjustments
-- and the statement totals from its history line.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0460, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  -- statement, unit, owner, tag, amount, payout before O2 of the unit (sen)
  fix constant text[][] := array[
    ['366b7a6f-9725-4fab-bfac-282ae79eded7', 'hp-unit-6a45ef174367b003d9034e10', 'wb-owner-0e0462684b82fe88', 'c1210a', '-200000', '208419'],
    ['7ed207ad-79d6-40d5-a07e-ae89cdbe2c2c', 'hp-unit-6a686a1561e7fb03c5ba6ec4', 'wb-owner-01eee1f76a4b9d42', 'c1013', '-100000', '240126']
  ];
  label constant text := 'RENOVATION BALANCE DEDUCTION';
  stamp constant text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  s record;
  u record;
  t record;
  aid text;
  copy jsonb;
  done_already int := 0;
begin
  if not exists (select 1 from units where id = fix[1][2]) then
    raise notice '0460: the units are not here (an empty database): nothing to do';
    return;
  end if;

  for i in 1 .. array_length(fix, 1) loop
    aid := 'adj-0460-' || fix[i][4] || '-oct';
    select * into s from owner_statements where id = fix[i][1] for update;
    if not found then raise exception '0460: statement % is not here', fix[i][1]; end if;
    if s.state <> 'finalised' or s.source <> 'generated' or s.period_start <> '2026-10-01' or s.owner_id <> fix[i][3] then
      raise exception '0460: statement % is % (%), %, owner %: not the finalised October statement made here', fix[i][1], s.state, s.source, s.period_start, s.owner_id;
    end if;
    if exists (select 1 from payouts where statement_id = fix[i][1]) then raise exception '0460: statement % has a payout', fix[i][1]; end if;
    select * into u from statement_units where statement_id = fix[i][1] and unit_id = fix[i][2] for update;
    if not found then raise exception '0460: unit % is not on statement %', fix[i][2], fix[i][1]; end if;
    if exists (select 1 from owner_adjustments where id = aid) then
      if not exists (select 1 from statement_lines where statement_id = fix[i][1] and adjustment_id = aid and amount = fix[i][5]::int)
         or u.net_payout <> u.payout_before_adjustments + fix[i][5]::int then
        raise exception '0460: % is there but statement % does not carry it as written', aid, fix[i][1];
      end if;
      done_already := done_already + 1;
      continue;
    end if;
    if u.payout_before_adjustments <> fix[i][6]::int or u.net_payout <> u.payout_before_adjustments
       or exists (select 1 from statement_lines where statement_id = fix[i][1] and unit_id = fix[i][2] and line_type = 'adjustment' and category not in ('guarantee_top_up', 'fixed_rent')) then
      raise exception '0460: unit % on statement % is payout RM %, net RM %, not RM % with no O2', fix[i][2], fix[i][1],
        u.payout_before_adjustments / 100.0, u.net_payout / 100.0, fix[i][6]::int / 100.0;
    end if;

    copy := jsonb_build_object('statement', to_jsonb(s),
      'units', (select jsonb_agg(to_jsonb(x)) from statement_units x where x.statement_id = s.id),
      'lines', (select jsonb_agg(to_jsonb(x) order by x.sort_order) from statement_lines x where x.statement_id = s.id));

    insert into owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, statement_id, source, created_by, created_at, updated_at)
      values (aid, fix[i][3], fix[i][2], 'charge', fix[i][5]::int, label, '2026-10-01', null, 'open', s.id, 'manual', null, stamp, stamp);
    insert into statement_lines (id, statement_id, unit_id, line_type, category, description, occurred_on, amount, sort_order, adjustment_id)
      values (gen_random_uuid()::text, s.id, fix[i][2], 'adjustment', 'owner_charge', label, '2026-10-01', fix[i][5]::int,
              (select coalesce(max(sort_order), 0) + 1 from statement_lines where statement_id = s.id), aid);
    update statement_units set net_payout = net_payout + fix[i][5]::int where statement_id = s.id and unit_id = fix[i][2];

    select coalesce(sum(amount) filter (where line_type = 'gross'), 0) as gross,
           coalesce(-sum(amount) filter (where line_type = 'management_fee'), 0) as fee,
           coalesce(-sum(amount) filter (where line_type = 'expense'), 0) as costs,
           coalesce(sum(amount) filter (where line_type = 'adjustment'), 0) as adjust,
           coalesce(sum(amount), 0) as net
      into t from statement_lines where statement_id = s.id;
    if t.net <> (select sum(net_payout) from statement_units where statement_id = s.id) then
      raise exception '0460: statement % lines add up to RM %, its units to RM %', s.id, t.net / 100.0, (select sum(net_payout) from statement_units where statement_id = s.id) / 100.0;
    end if;
    update owner_statements set gross_booking_value = t.gross, management_fee = t.fee, expenses_total = t.costs, adjustments_total = t.adjust, net_payout = t.net where id = s.id;
    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0460', 'statement.update', 'owner_statements', s.id, copy::text,
       jsonb_build_object('net_payout', t.net, 'reason', 'October renovation balance deduction as on finance''s statement, finance 9 Dec 2026')::text,
       'system', stamp);
  end loop;

  if done_already = array_length(fix, 1) then raise notice '0460: already applied: nothing to do'; return; end if;
  if done_already > 0 then raise exception '0460: % of the October deductions are there already and the others are not', done_already; end if;
  raise notice '0460: October renovation deductions added: C-12-10 (A) RM 2,000.00, C-10-13 RM 1,000.00';
end $$;
