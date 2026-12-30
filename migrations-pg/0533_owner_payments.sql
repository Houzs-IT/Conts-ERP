-- 0533_owner_payments: a voucher that pays owners knows which of them it pays. On the Unit report several units are ticked
-- and Paid is pressed once: one payment voucher, a line for each unit. chew, 21 Dec 2026: "应该先记欠账，然后payment还钱" (the
-- debt is booked first, the payment then pays it), "我可能几个unit一次过完的" (several units may be paid at once), "合成一张"
-- (in one voucher).
--
-- 1. scm.payment_vouchers.owner_month, owner_kind: the month ('2026-11') and the kind (PS shares, LT rents) whose owners'
--    invoice (0528) the voucher pays; null on every other voucher.
-- 2. scm.payment_voucher_lines.owner_statement_id: with the line's unit, the line of that invoice it pays; null for a rent
--    with no statement (rent to rent) and on every other voucher.
-- 3. pos.owners_owed(p_month text): read only, security definer, as pos.ledger_unit_rent (0525). Property OS cannot read
--    the ledger itself, so this gives the Unit report each line of the month's owners' invoices and the voucher that pays
--    it, if any. What is paid is kept nowhere else: a cancelled voucher pays nobody, so its units are owed again by
--    themselves. In the company's books (company 1, the only one).
-- 4. scm.acc_bank_statement_matches: one more reason a bank line was matched, 'owners'. The bank shows a line for each
--    unit, and the one voucher that pays them is matched to all of them (engine/backend/src/conts/owner-bank-lines.ts).
--
-- The engine writes them (engine/backend/src/conts/owner-payments.ts); nothing is booked by this file.
--
-- REVERSAL (revert the code first; cancel the vouchers it raised, or which units they paid is lost):
--   drop function if exists pos.owners_owed(text);
--   alter table scm.payment_voucher_lines drop column if exists owner_statement_id;
--   drop index if exists scm.payment_vouchers_owner_month;
--   alter table scm.payment_vouchers drop constraint if exists payment_vouchers_owner_month_kind;
--   alter table scm.payment_vouchers drop column if exists owner_kind, drop column if exists owner_month;
--   update scm.acc_bank_statement_matches set match_reason = 'manual' where match_reason = 'owners';
--   alter table scm.acc_bank_statement_matches drop constraint acc_bank_match_reason;
--   alter table scm.acc_bank_statement_matches add constraint acc_bank_match_reason
--     check (match_reason is null or match_reason in ('ref', 'amount+date', 'manual', 'amount+name', 'amount+document', 'qr+report', 'booking.com', 'receipt', 'receipt+name'));
--   notify pgrst, 'reload schema';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0533_owner_payments, the dry
-- run first.

set local lock_timeout = '5s';

alter table scm.payment_vouchers
  add column if not exists owner_month text,
  add column if not exists owner_kind text;
alter table scm.payment_vouchers drop constraint if exists payment_vouchers_owner_month_kind;
alter table scm.payment_vouchers add constraint payment_vouchers_owner_month_kind
  check ((owner_month is null) = (owner_kind is null)
    and (owner_month is null or owner_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$') and (owner_kind is null or owner_kind in ('PS', 'LT')));
create index if not exists payment_vouchers_owner_month
  on scm.payment_vouchers (company_id, owner_month, owner_kind) where owner_month is not null;

alter table scm.payment_voucher_lines add column if not exists owner_statement_id text;

create or replace function pos.owners_owed(p_month text)
returns table (kind text, invoice_no text, statement_id text, unit_id text, amount_sen bigint, voucher_no text, paid_on date, posted boolean)
language sql stable security definer
set search_path = ''
as $$
  select i.owner_kind, i.invoice_number, l.owner_statement_id, l.unit_id, l.amount_sen, p.pv_number, p.voucher_date, p.posted
    from scm.ap_invoices i
    join scm.ap_invoice_lines l on l.invoice_id = i.id
    left join lateral (
      select v.pv_number, v.voucher_date, v.status = 'POSTED' as posted
        from scm.payment_vouchers v
        join scm.payment_voucher_lines vl on vl.pv_id = v.id
       where v.company_id = 1 and v.owner_month = i.owner_month and v.owner_kind = i.owner_kind and v.status <> 'CANCELLED'
         and vl.unit_id = l.unit_id and vl.owner_statement_id is not distinct from l.owner_statement_id
       limit 1
    ) p on true
   where i.company_id = 1 and i.owner_month = p_month and i.status <> 'CANCELLED'
$$;

revoke all on function pos.owners_owed(text) from public;
grant execute on function pos.owners_owed(text) to pos_app;

alter table scm.acc_bank_statement_matches drop constraint if exists acc_bank_match_reason;
alter table scm.acc_bank_statement_matches add constraint acc_bank_match_reason
  check (match_reason is null or match_reason in ('ref', 'amount+date', 'manual', 'amount+name', 'amount+document', 'qr+report', 'booking.com', 'receipt', 'receipt+name', 'owners'));

-- The tables' grants cover the new columns.
notify pgrst, 'reload schema';
