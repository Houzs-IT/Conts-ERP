-- APPLIED to production on 9 Dec 2026 (16:31 Malaysian time) as migration 0456 (migrate-production.yml, --only=0456,
-- the dry run first), after #1644 was merged. Kept here, not in migrations-pg: a one-off change of production rows;
-- public.pos_migrations keeps its row. It said: "0456: 9 workbook statement lines corrected on 9 statements ...:
-- payouts RM 26,470.34 -> RM 24,447.06, C-12-10 July payout deleted".
-- Checked after (live): A-13A-03 Aug 2,613.25; D-25-11 Aug 2,732.18; D-45-12 Aug 2,976.55; D-49-03A Aug 2,986.65;
-- C-12-10 Jul -302.30 (no payout), Aug 1,712.15; C-30-10 Jul 3,545.66, Aug 4,692.23; D-38-07 Jun 3,188.39.
--
-- 0456_package_d_workbook_payouts: one-off data fix of 9 owner statements imported from the owner workbook (Package D,
-- "Split + yearly minimum"), finance 9 Dec 2026 ("Yes, correct all 9"; D-38-07 June: "3188.39").
--
-- The owner workbook was imported on 9 Oct 2026 while its June to August payouts still used the old rule (a short month
-- topped up to the monthly minimum, yearly guarantee / 12). The owner statements finance sent and paid use the
-- cumulative rule (the Guaranteed Rent Subsidy Tracker: the owner gets at least the guarantee earned to date). Checked
-- against the latest statements (Owner_Reports_Per_Unit JUN 2026, JUL 2026, AUG 2026 (1), SEP 2026 (1), 9 Dec 2026):
-- 119 unit-months agree; these 9 do not, and each figure below is the Net Payout printed on that month's statement.
--   A-13A-03    Aug 2026  RM 3,100.00 -> RM 2,613.25  (top-up 459.32, not 946.07)
--   D-25-11     Aug 2026  RM 3,100.00 -> RM 2,732.18  (top-up 125.00, not 492.82)
--   D-45-12     Aug 2026  RM 3,100.00 -> RM 2,976.55  (no top-up)
--   D-49-03A    Aug 2026  RM 3,184.26 -> RM 2,986.65  (no top-up; water Jul 26 RM 84.26)
--   C-12-10 (B) Jul 2026  RM  -150.00 -> RM  -725.92  (the A+B statement: Net Payout RM -302.30)
--   C-12-10 (B) Aug 2026  RM 1,850.00 -> RM 1,542.82  (the A+B statement: Net Payout RM 1,712.15)
--   C-30-10 (B) Jul 2026  RM 1,637.10 -> RM 1,333.03  (the A+B statement: Net Payout RM 3,545.66)
--   C-30-10 (B) Aug 2026  RM 1,750.00 -> RM 1,687.22  (the A+B statement: Net Payout RM 4,692.23)
--   D-38-07     Jun 2026  RM 3,088.39 -> RM 3,188.39  (May's RM 100.00 guarantee paid in June)
-- On the A+B statements only unit B changes: unit A's lines already agree.
--
-- Each change is one statement line, as the import writes it: a "no breakdown" payout line takes the new payout; on a
-- month with a breakdown the line between the unit's profit and its payout (the company and agent share, or a top-up)
-- takes the new difference. Income and deductions do not change. The statement's totals are worked out again from its
-- lines as the import does, and its payout takes the new net. C-12-10's July net becomes RM -302.30, nothing was paid,
-- and the import makes no payout for a net of nil or less, so that payout row is deleted.
-- One history line per statement ("Data fix 0456", statement.update) with the statement, lines and payout before.
--
-- Pre-checks: every statement is there, from the owner workbook and paid, every line is as imported (unit, type and
-- amount), its totals agree with its lines, and its payout is the old net. A line already at its new figure counts as
-- done. Anything else stops it with nothing changed. On an empty database nothing changes, and run again it changes
-- nothing.
--
-- REVERSAL: the history lines ("Data fix 0456") hold each statement, its lines and its payout as they were; put them back.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0456, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  -- statement, line, unit, old type, old amount, new type, new amount (sen)
  want constant text[][] := array[
    ['wb-stmt-c240eecfdc4a02d5-202608', 'wb-stmt-c240eecfdc4a02d5-202608-3', 'hp-unit-6a1980898b7aab040db1f2a0', 'adjustment',     '22809',  'management_fee', '-25866'],
    ['wb-stmt-0ceaa4a342596ae1-202608', 'wb-stmt-0ceaa4a342596ae1-202608-3', 'hp-unit-6a45f09fdcf17b03bc41bdf7', 'management_fee', '-62455', 'management_fee', '-99237'],
    ['wb-stmt-f0899a3d6ef8baa3-202608', 'wb-stmt-f0899a3d6ef8baa3-202608-3', 'hp-unit-6a3b84b782213203fd1eb6fb', 'management_fee', '-86873', 'management_fee', '-99218'],
    ['wb-stmt-870cd4cc96e92bbc-202608', 'wb-stmt-870cd4cc96e92bbc-202608-3', 'hp-unit-6a3b8523e9569d03ef07141f', 'management_fee', '-68560', 'management_fee', '-88321'],
    ['wb-stmt-6f6601a108dd4334-202607', 'wb-stmt-6f6601a108dd4334-202607-1', 'hp-unit-6a45ef7f1bb763041083b771', 'adjustment',     '-15000', 'adjustment',     '-72592'],
    ['wb-stmt-6f6601a108dd4334-202608', 'wb-stmt-6f6601a108dd4334-202608-6', 'hp-unit-6a45ef7f1bb763041083b771', 'management_fee', '-20709', 'management_fee', '-51427'],
    ['wb-stmt-479a3559831905bb-202607', 'wb-stmt-479a3559831905bb-202607-1', 'hp-unit-6a4b305ee5ebf503c92e9a81', 'adjustment',     '163710', 'adjustment',     '133303'],
    ['wb-stmt-479a3559831905bb-202608', 'wb-stmt-479a3559831905bb-202608-6', 'hp-unit-6a4b305ee5ebf503c92e9a81', 'management_fee', '-49963', 'management_fee', '-56241'],
    ['wb-stmt-47276e7e06927c2d-202606', 'wb-stmt-47276e7e06927c2d-202606-0', 'hp-unit-6a197fc405c61517451a7ddd', 'adjustment',     '308839', 'adjustment',     '318839']
  ];
  -- each statement's net before and after (sen)
  nets constant text[][] := array[
    ['wb-stmt-c240eecfdc4a02d5-202608', '310000', '261325'],
    ['wb-stmt-0ceaa4a342596ae1-202608', '310000', '273218'],
    ['wb-stmt-f0899a3d6ef8baa3-202608', '310000', '297655'],
    ['wb-stmt-870cd4cc96e92bbc-202608', '318426', '298665'],
    ['wb-stmt-6f6601a108dd4334-202607', '27362',  '-30230'],
    ['wb-stmt-6f6601a108dd4334-202608', '201933', '171215'],
    ['wb-stmt-479a3559831905bb-202607', '384973', '354566'],
    ['wb-stmt-479a3559831905bb-202608', '475501', '469223'],
    ['wb-stmt-47276e7e06927c2d-202606', '308839', '318839']
  ];
  i int;
  s record;
  l record;
  t record;
  p record;
  todo int := 0;
  done_already int := 0;
  copy jsonb;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not exists (select 1 from owner_statements where id = any (select nets[k][1] from generate_subscripts(nets, 1) k)) then
    raise notice '0456: the workbook statements are not here (an empty database): nothing to do';
    return;
  end if;

  -- Every line as imported, or already at its new figure.
  for i in 1 .. array_length(want, 1) loop
    select * into s from owner_statements where id = want[i][1] for update;
    if not found then raise exception '0456: statement % is not here', want[i][1]; end if;
    if s.source <> 'owner_workbook' or s.state <> 'paid' then
      raise exception '0456: statement % is % (%), not a paid workbook statement', want[i][1], s.state, s.source;
    end if;
    select * into l from statement_lines where id = want[i][2] and statement_id = want[i][1] for update;
    if not found then raise exception '0456: line % is not on statement %', want[i][2], want[i][1]; end if;
    if l.unit_id is distinct from want[i][3] then raise exception '0456: line % is for unit %, not %', want[i][2], l.unit_id, want[i][3]; end if;
    if l.line_type = want[i][6] and l.amount = want[i][7]::int then
      done_already := done_already + 1;
    elsif l.line_type = want[i][4] and l.amount = want[i][5]::int then
      todo := todo + 1;
    else
      raise exception '0456: line % is % RM %, not % RM % as imported', want[i][2], l.line_type, l.amount / 100.0, want[i][4], want[i][5]::int / 100.0;
    end if;
  end loop;
  if todo = 0 then raise notice '0456: all 9 lines are at their new figures already: nothing to do'; return; end if;
  if done_already > 0 then raise exception '0456: % of the 9 lines are changed already and % are not', done_already, todo; end if;

  -- Each statement's totals agree with its lines, and its payout is its net.
  for i in 1 .. array_length(nets, 1) loop
    select * into s from owner_statements where id = nets[i][1];
    select coalesce(sum(amount) filter (where line_type = 'gross'), 0) as gross,
           coalesce(-sum(amount) filter (where line_type = 'management_fee'), 0) as fee,
           coalesce(-sum(amount) filter (where line_type = 'expense'), 0) as costs,
           coalesce(sum(amount) filter (where line_type = 'adjustment'), 0) as adjust,
           coalesce(sum(amount), 0) as net
      into t from statement_lines where statement_id = nets[i][1];
    if s.net_payout <> nets[i][2]::int or t.net <> s.net_payout or t.gross <> s.gross_booking_value or t.fee <> s.management_fee
       or t.costs <> s.expenses_total or t.adjust <> s.adjustments_total then
      raise exception '0456: statement % totals (net RM %) do not agree with its lines (net RM %) or are not as checked on 9 Dec 2026 (RM %)',
        nets[i][1], s.net_payout / 100.0, t.net / 100.0, nets[i][2]::int / 100.0;
    end if;
    select * into p from payouts where statement_id = nets[i][1];
    if not found or p.amount <> s.net_payout or p.state <> 'paid' or p.source <> 'owner_workbook' then
      raise exception '0456: statement % payout is not the paid workbook payout of RM %', nets[i][1], s.net_payout / 100.0;
    end if;
    if (select count(*) from payouts where statement_id = nets[i][1]) <> 1 then
      raise exception '0456: statement % has more than one payout', nets[i][1];
    end if;
  end loop;

  -- The changes, one statement at a time.
  for i in 1 .. array_length(nets, 1) loop
    select * into s from owner_statements where id = nets[i][1];
    select * into p from payouts where statement_id = nets[i][1];
    copy := jsonb_build_object('statement', to_jsonb(s),
      'lines', (select jsonb_agg(to_jsonb(x) order by x.sort_order) from statement_lines x where x.statement_id = nets[i][1]),
      'payout', to_jsonb(p));

    for l in select * from generate_subscripts(want, 1) k where want[k][1] = nets[i][1] loop
      update statement_lines
         set line_type = want[l.k][6],
             category = case when want[l.k][6] = 'management_fee' then null else category end,
             description = case when want[l.k][4] = 'adjustment' and want[l.k][6] = 'management_fee'
                                then replace(description, 'guaranteed rent top-up', 'company and agent share') else description end,
             amount = want[l.k][7]::int
       where id = want[l.k][2];
    end loop;

    select coalesce(sum(amount) filter (where line_type = 'gross'), 0) as gross,
           coalesce(-sum(amount) filter (where line_type = 'management_fee'), 0) as fee,
           coalesce(-sum(amount) filter (where line_type = 'expense'), 0) as costs,
           coalesce(sum(amount) filter (where line_type = 'adjustment'), 0) as adjust,
           coalesce(sum(amount), 0) as net
      into t from statement_lines where statement_id = nets[i][1];
    if t.net <> nets[i][3]::int then
      raise exception '0456: statement % net works out at RM %, not RM %', nets[i][1], t.net / 100.0, nets[i][3]::int / 100.0;
    end if;
    update owner_statements
       set gross_booking_value = t.gross, management_fee = t.fee, expenses_total = t.costs, adjustments_total = t.adjust, net_payout = t.net
     where id = nets[i][1];
    if t.net > 0 then
      update payouts set amount = t.net where id = p.id;
    else
      delete from payouts where id = p.id;
    end if;

    insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
      (null, 'Data fix 0456', 'statement.update', 'owner_statements', nets[i][1], copy::text,
       jsonb_build_object('net_payout', t.net, 'payout', case when t.net > 0 then to_jsonb(t.net) else to_jsonb('deleted'::text) end,
         'reason', 'Package D payout as on the statement paid (cumulative guarantee), finance 9 Dec 2026')::text,
       'system', stamp);
  end loop;

  raise notice '0456: 9 workbook statement lines corrected on 9 statements (A-13A-03, D-25-11, D-45-12, D-49-03A Aug; C-12-10 (B) Jul and Aug; C-30-10 (B) Jul and Aug; D-38-07 Jun): payouts RM 26,470.34 -> RM 24,447.06, C-12-10 July payout deleted';
end $$;
