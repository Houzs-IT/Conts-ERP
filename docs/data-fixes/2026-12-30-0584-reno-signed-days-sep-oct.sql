-- APPLIED to production on 30 Dec 2026 (15:08 Malaysian time) as migration 0584_reno_signed_days_sep_oct
-- (migrate-production.yml, --only=0584_reno_signed_days_sep_oct, the dry run first, which had it as the only one pending),
-- after #2242 was merged. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations keeps
-- its row. The run ended green: "41 contracts have the day they were signed, 30 of them in September; November's percentages
-- stand from September". Nothing to publish: no code changed.
-- Checked after (read only): the 41 signed days and their History, September's percentages the same as November's, and the
-- live page over three months: 30 orders signed in September, 11 in October and November's 11 as before, each by brand.
-- 0584_reno_signed_days_sep_oct: Renovation's Performance profit and loss gets what it needs to show September and October
-- 2026. The owner, 30 Dec 2026: "补，9 月和 10 月都补进去".
--
-- Why: Performance counts an order in the month it was signed, from the first month that has expected cost percentages
-- (engine/backend/src/acc/reno-performance.ts). The first set starts in November 2026. And a contract AutoCount already had
-- is counted only once it has a signed day, because its own date is the day it was entered here. So both months were empty.
--
-- What changes, company 1 only. Nothing is posted, and no order, payment or amount changes:
--   1. The percentages of November 2026 stand from September 2026 too: one row, copied from November's own.
--   2. 41 contracts get the day the customer signed, from the renovation payment tracker: 30 in September, 11 in October.
-- Both are in the History, as when finance saves them on the page.
--
-- It stops, and nothing changes, when one of the 41 is no renovation contract, is cancelled, was not in AutoCount or has a
-- signed day already, or when November 2026 is not the first month with percentages. On an empty database it does nothing.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, in one transaction, while finance has not changed any of them on the page since:
--   update scm.reno_so_contracts set signed_on = null where company_id = 1 and so_doc_no in
--     (select so_doc_no from scm.mfg_so_audit_log where actor_name_snapshot = 'Data fix 0584');
--   delete from scm.reno_cost_rates where company_id = 1 and from_month = '2026-09' and set_by = 'Data fix 0584';
--   delete from scm.mfg_so_audit_log where actor_name_snapshot = 'Data fix 0584';
--   delete from scm.entity_audit_log where actor_name_snapshot = 'Data fix 0584';
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0584_reno_signed_days_sep_oct, the
--   dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  who constant text := 'Data fix 0584';
  why text;
  n int;
begin
  create temp table k0584 (doc text primary key, signed_on date not null) on commit drop;
  insert into k0584 (doc, signed_on)
  select 'TC-SO-' || unnest(d.orders), d.signed_on from (values
    (date '2026-09-01', array['2610-020']),
    (date '2026-09-02', array['2610-048', '2610-049', '2610-050']),
    (date '2026-09-05', array['2610-008']),
    (date '2026-09-07', array['2609-001', '2610-051', '2610-052', '2610-053', '2610-054']),
    (date '2026-09-09', array['2610-056', '2610-057']),
    (date '2026-09-10', array['2609-002', '2610-023', '2610-055']),
    (date '2026-09-11', array['2610-014', '2610-058', '2610-059', '2610-060']),
    (date '2026-09-12', array['2610-009', '2610-012', '2610-022', '2610-061']),
    (date '2026-09-13', array['2610-015']),
    (date '2026-09-14', array['2610-021', '2610-062']),
    (date '2026-09-19', array['2610-063']),
    (date '2026-09-25', array['2611-059']),
    (date '2026-09-28', array['2611-061']),
    (date '2026-09-30', array['2610-064']),
    (date '2026-10-01', array['2611-055']),
    (date '2026-10-04', array['2610-065']),
    (date '2026-10-06', array['2610-011']),
    (date '2026-10-07', array['2610-003']),
    (date '2026-10-09', array['2610-004']),
    (date '2026-10-16', array['2610-005']),
    (date '2026-10-20', array['2610-006']),
    (date '2026-10-23', array['2610-066']),
    (date '2026-10-26', array['2610-067']),
    (date '2026-10-27', array['2610-068']),
    (date '2026-10-31', array['2611-060'])
  ) as d(signed_on, orders);

  if not exists (select 1 from reno_so_contracts c where c.company_id = co and c.so_doc_no in (select doc from k0584)) then
    raise notice '0584: none of the contracts is there (an empty database): nothing to do';
    return;
  end if;
  perform 1 from reno_so_contracts c where c.company_id = co and c.so_doc_no in (select doc from k0584) for update;

  select string_agg(p.doc || ' ' || p.why, '; ' order by p.doc) into why from (
    select k.doc, case
        when c.so_doc_no is null or o.so_kind::text is distinct from 'RENOVATION' then 'is no renovation contract'
        when o.status::text = 'CANCELLED' then 'is cancelled'
        when coalesce(c.golive_contract_sen, 0) <= 0 then 'was not in AutoCount'
        when c.signed_on is not null then 'has a signed day already'
      end as why
      from k0584 k
      left join mfg_sales_orders o on o.company_id = co and o.doc_no = k.doc
      left join reno_so_contracts c on c.company_id = co and c.so_doc_no = k.doc) p
   where p.why is not null;
  if why is not null then raise exception '0584: %. Nothing changed.', why; end if;
  if (select min(r.from_month) from reno_cost_rates r where r.company_id = co) is distinct from '2026-11' then
    raise exception '0584: November 2026 is not the first month with percentages. Nothing changed.';
  end if;

  -- 1: the percentages.
  insert into reno_cost_rates (company_id, from_month, package_bp, fixture_bp, carpentry_bp, furniture_bp, setup_bp, fee_bp, set_by)
  select r.company_id, '2026-09', r.package_bp, r.fixture_bp, r.carpentry_bp, r.furniture_bp, r.setup_bp, r.fee_bp, who
    from reno_cost_rates r where r.company_id = co and r.from_month = '2026-11';
  insert into entity_audit_log (company_id, entity_type, entity_id, action, actor_name_snapshot, field_changes, source, note)
  select co, 'LEDGER_SETTINGS', co::text, 'UPDATE', who,
         jsonb_agg(jsonb_build_object('field', 'reno_cost_rates 2026-09 ' || f.kind, 'from', null, 'to', f.bp) order by f.place),
         'migration', 'The same percentages as November 2026'
    from reno_cost_rates r
    cross join lateral (values (1, 'package', r.package_bp), (2, 'fixture', r.fixture_bp), (3, 'carpentry', r.carpentry_bp),
                               (4, 'furniture', r.furniture_bp), (5, 'setup', r.setup_bp), (6, 'fee', r.fee_bp)) as f(place, kind, bp)
   where r.company_id = co and r.from_month = '2026-09';

  -- 2: the signed days.
  update reno_so_contracts c set signed_on = k.signed_on from k0584 k where c.company_id = co and c.so_doc_no = k.doc;
  get diagnostics n = row_count;
  insert into mfg_so_audit_log (so_doc_no, company_id, action, actor_name_snapshot, field_changes, source, note)
  select k.doc, co, 'UPDATE_DETAILS', who,
         jsonb_build_array(jsonb_build_object('field', 'signedOn', 'from', null, 'to', k.signed_on)),
         'migration', 'The day the customer signed, from the renovation payment tracker'
    from k0584 k;

  raise notice '0584: % contracts have the day they were signed, % of them in September; November''s percentages stand from September',
    n, (select count(*) from k0584 k where k.signed_on < date '2026-10-01');
end $$;
