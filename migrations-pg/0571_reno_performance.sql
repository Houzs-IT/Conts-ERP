-- 0571_reno_performance: what Renovation's Performance profit and loss is worked out from (owner, 29 Dec 2026: "reno 我要有
-- performance（当月的sales） 和 actual 的reno PNL").
--
--   scm.reno_cost_rates               the share of its price an order is expected to cost, by kind of work, from a month until
--                                     a later month has its own. One row is a month's whole set, in basis points. Finance
--                                     enters them on the Profit and loss page; none is set here, and with none the page shows
--                                     the ledger alone.
--   scm.reno_so_contracts.signed_on   the day the customer signed, for an order entered later than that; null = the order's
--                                     own date. Performance alone reads it.
--
-- Read and written by engine/backend/src/acc/reno-performance.ts. Additive only: one table, one column, no row changes.
-- REVERSAL (revert the code first): drop table if exists scm.reno_cost_rates;
--   alter table scm.reno_so_contracts drop column if exists signed_on;
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0571_reno_performance, the dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create table if not exists scm.reno_cost_rates (
  company_id   bigint not null,
  from_month   text not null check (from_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  package_bp   integer not null check (package_bp between 0 and 10000),
  fixture_bp   integer not null check (fixture_bp between 0 and 10000),
  carpentry_bp integer not null check (carpentry_bp between 0 and 10000),
  furniture_bp integer not null check (furniture_bp between 0 and 10000),
  setup_bp     integer not null check (setup_bp between 0 and 10000),
  fee_bp       integer not null check (fee_bp between 0 and 10000),
  set_by       text,
  set_at       timestamptz not null default now(),
  primary key (company_id, from_month)
);
alter table scm.reno_cost_rates owner to scm_engine;
alter table scm.reno_cost_rates enable row level security;
revoke all on scm.reno_cost_rates from anon, authenticated;
grant all on scm.reno_cost_rates to service_role, pos_app;

alter table scm.reno_so_contracts add column if not exists signed_on date;

notify pgrst, 'reload schema';
