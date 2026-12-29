-- 0572_reno_auto_bill: the system invoices a renovation instalment once it is paid in full (owner, 29 Dec 2026).
--
--   scm.acc_company_settings.reno_auto_bill   the company lets the system do it. Off until somebody turns it on: Finance ›
--                                             Accounting › Self-check, "Renovation instalments paid in full with no invoice".
--   scm.reno_so_contracts.bill_hold           "Hold invoices" on one contract: the system leaves its paid instalments alone.
--                                             bill_hold_by / bill_hold_at say who changed it last, and when.
--
-- Read and written by engine/backend/src/scm/lib/renovation-auto-bill.ts, which reads a database without these columns as
-- off and not held. Additive only: four columns, no row changes.
-- REVERSAL (revert the code first): alter table scm.acc_company_settings drop column if exists reno_auto_bill;
--   alter table scm.reno_so_contracts drop column if exists bill_hold, drop column if exists bill_hold_by, drop column if exists bill_hold_at;
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0572_reno_auto_bill, the dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.acc_company_settings add column if not exists reno_auto_bill boolean not null default false;

alter table scm.reno_so_contracts
  add column if not exists bill_hold boolean not null default false,
  add column if not exists bill_hold_by text,
  add column if not exists bill_hold_at timestamptz;

notify pgrst, 'reload schema';
