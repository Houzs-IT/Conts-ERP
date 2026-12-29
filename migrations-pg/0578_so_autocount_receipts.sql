-- REVERSAL (revert the code first): drop table if exists scm.so_autocount_receipts;
-- GRANTS: as scm.so_autocount_received (0403).
--
-- The AutoCount receipts behind what a customer had paid on an order before go-live (owner, 29 Dec 2026: "可以记录比较详细的吗",
-- of a printed order that gave that money one line with no date). The figure itself stays where it is: worked out for a
-- contract (acc/reno-paid-before-golive), or given (scm.reno_so_contracts.autocount_received_sen,
-- scm.so_autocount_received). This only says what it is made of, so the order's page, its print and the phone can give each
-- receipt its own line. They are shown while they add up to the figure; else it is one line, as before. Nothing is posted:
-- AutoCount's opening balances and journals carry the money.
--
-- Finance brings them in on Ledger setup (POST /accounting/opening/receipts). method: how the money came in, where it is
-- known. A receipt may stand on two orders, each with its part.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0578_so_autocount_receipts, dry
-- run first.

set local lock_timeout = '5s';

create table if not exists scm.so_autocount_receipts (
  so_doc_no text not null references scm.mfg_sales_orders(doc_no) on delete cascade,
  receipt_no text not null check (receipt_no <> ''),
  company_id integer not null,
  received_on date not null,
  method text,
  amount_sen bigint not null check (amount_sen > 0),
  set_by text,
  set_at timestamptz not null default now(),
  primary key (so_doc_no, receipt_no)
);
alter table scm.so_autocount_receipts owner to scm_engine;
alter table scm.so_autocount_receipts enable row level security;
revoke all on scm.so_autocount_receipts from anon, authenticated;
grant all on scm.so_autocount_receipts to service_role, pos_app;

notify pgrst, 'reload schema';
