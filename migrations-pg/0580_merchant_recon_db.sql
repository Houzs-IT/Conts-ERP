-- REVERSAL (revert the code first): drop table if exists scm.acc_previous_payment_records; drop view scm.acc_acquirers and
-- create it again as in 0044, with the grants below; alter table scm.acc_acquirer_config drop column so_names; alter table
-- scm.acc_company_settings drop column books_start_date, drop column opening_stock, drop column opening_locked_at, drop
-- column opening_locked_by.
--
-- Merchant Recon's database part. The page came over from Houzs without it, so every opening answered a server error
-- (Anson, 30 Dec 2026: 10 in one morning). Houzs migrations 20261021T1400, 20261111T0400 and, of 20261028T2100, the four
-- settings only: Conts's reports keep their own start day (ledger_start_date) and their views are not touched.
--   so_names: other names a merchant is keyed as on a payment. Empty for every merchant; Setup fills it.
--   acc_previous_payment_records: payments marked as the previous system's. Empty.
--   books_start_date and the opening_ columns: empty, which the code reads as "every journal counts".
-- Only adds; no row is changed and nothing is posted.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0580_merchant_recon_db, dry run
-- first.

set local lock_timeout = '5s';

alter table scm.acc_acquirer_config add column if not exists so_names text[] not null default '{}';

create or replace view scm.acc_acquirers as
 select l.company_id, g.code, g.display_name, l.transit_account_code, l.fee_account_code, l.bank_account_code,
    g.statement_format, g.has_unique_ref, g.fee_method, g.date_tolerance_days, g.column_map, g.total_net_label,
    g.summary_totals, g.dates_have_no_year, (g.is_active and l.is_active) as is_active, g.so_names
   from scm.acc_company_acquirers l join scm.acc_acquirer_config g on g.code = l.acquirer_code;

create table if not exists scm.acc_previous_payment_records (
  id bigint generated always as identity primary key,
  company_id bigint not null references public.companies(id),
  payment_source text not null constraint acc_previous_payment_source check (payment_source in ('SOPAY', 'SIPAY')),
  payment_id text not null,
  marked_by text,
  marked_at timestamptz not null default now(),
  constraint acc_previous_payment_once unique (company_id, payment_source, payment_id)
);
alter table scm.acc_previous_payment_records owner to scm_engine;
alter table scm.acc_previous_payment_records enable row level security;
revoke all on scm.acc_previous_payment_records from anon, authenticated;
grant all on scm.acc_previous_payment_records to service_role, pos_app;

alter table scm.acc_company_settings
  add column if not exists books_start_date date,
  add column if not exists opening_stock jsonb,
  add column if not exists opening_locked_at timestamptz,
  add column if not exists opening_locked_by text;

notify pgrst, 'reload schema';
