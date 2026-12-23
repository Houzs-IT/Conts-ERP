-- 0528_owner_invoices: what owners are owed goes into the ledger when the Unit report is made final, as one AP invoice a
-- month for the shares and one for the rents, a line for each unit. chew, 21 Dec 2026: "应该先记欠账，然后payment还钱" (the
-- debt is booked first, the payment then pays it) and "开一张list 全部" (one invoice listing them all).
--
-- 1. Five accounts it needs, each agreed with chew on 22 Dec 2026, in company 1:
--      405-0004 RENT COLLECTED FOR OWNERS     a tenant's rent that belongs to the owner, until it is paid to them;
--      405-0005 BILLS PAID BY OWNERS          a bill the owner paid for us, from the day it is entered until the month's
--                                             invoice pays it back;
--      471-0000 RENTAL RECEIVED IN ADVANCE    a tenant's rent for a later month, until that month;
--      550-0100 LISTING MANAGEMENT FEE        our fee on a unit we manage for its owner;
--      570-0010 OWNER STAY CLEANING FEE       the cleaning an owner pays for after staying in their own unit.
--    570-0010 stands beside 570-0000 and not under it: 570-0000 is posted to, and an account with others under it cannot
--    be. An account that exists already is left as it is.
-- 2. scm.ap_invoices.owner_month, owner_kind: the month ('2026-11') and the kind of an owners' invoice, PS (the shares,
--    supplier 400-P002) or LT (the rents, supplier 400-L002); null on every other bill. One invoice for each month and
--    kind, cancelled ones aside.
-- 3. scm.ap_invoice_lines.owner_statement_id: the owner's statement a line pays (pos.owner_statements.id); null on a rent
--    with no statement (rent to rent) and on every other bill.
--
-- The engine writes them (engine/backend/src/conts/owner-invoices.ts); nothing is booked by this file.
--
-- REVERSAL (revert the code first; an account that has entries stays):
--   drop index if exists scm.ap_invoices_one_owner_month;
--   alter table scm.ap_invoice_lines drop column if exists owner_statement_id;
--   alter table scm.ap_invoices drop constraint if exists ap_invoices_owner_month_kind;
--   alter table scm.ap_invoices drop column if exists owner_kind, drop column if exists owner_month;
--   delete from scm.accounts a where a.company_id = 1
--     and a.account_code in ('405-0004', '405-0005', '471-0000', '550-0100', '570-0010')
--     and not exists (select 1 from scm.journal_entry_lines l where l.company_id = 1 and l.account_code = a.account_code);
--   notify pgrst, 'reload schema';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0528_owner_invoices, the dry
-- run first.

set local lock_timeout = '5s';

insert into scm.accounts (company_id, account_code, account_name, account_type, parent_code, section) values
  (1, '405-0004', 'RENT COLLECTED FOR OWNERS',  'LIABILITY', null,       'CURRENT LIABILITIES'),
  (1, '405-0005', 'BILLS PAID BY OWNERS',       'LIABILITY', null,       'CURRENT LIABILITIES'),
  (1, '471-0000', 'RENTAL RECEIVED IN ADVANCE', 'LIABILITY', null,       'CURRENT LIABILITIES'),
  (1, '550-0100', 'LISTING MANAGEMENT FEE',     'INCOME',    '550-0000', 'SALES'),
  (1, '570-0010', 'OWNER STAY CLEANING FEE',    'INCOME',    null,       'SALES')
on conflict (company_id, account_code) do nothing;

alter table scm.ap_invoices
  add column if not exists owner_month text,
  add column if not exists owner_kind text;
alter table scm.ap_invoices drop constraint if exists ap_invoices_owner_month_kind;
alter table scm.ap_invoices add constraint ap_invoices_owner_month_kind
  check ((owner_month is null) = (owner_kind is null)
    and (owner_month is null or owner_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$') and (owner_kind is null or owner_kind in ('PS', 'LT')));
create unique index if not exists ap_invoices_one_owner_month
  on scm.ap_invoices (company_id, owner_month, owner_kind) where owner_month is not null and status <> 'CANCELLED';

alter table scm.ap_invoice_lines add column if not exists owner_statement_id text;

-- The tables' grants cover the new columns.
notify pgrst, 'reload schema';
