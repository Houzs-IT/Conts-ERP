-- REVERSAL: drop index if exists scm.staff_receipts_bill_no_key_idx; drop index if exists scm.payment_requests_bill_no_key_idx;
--   alter table scm.staff_receipts drop column if exists bill_no, drop column if exists bill_no_key, drop column if exists bill_date, drop column if exists bill_items;
--   alter table scm.payment_requests drop column if exists bill_no, drop column if exists bill_no_key, drop column if exists bill_date, drop column if exists bill_items;
-- What the bill itself says, kept on a claim, a petty cash receipt and a payment request so the next one can be checked
-- against it (finance, 18 Dec 2026: "cross check with a few dimensions, like company name, invoice no, date, items,
-- amount. For lalamove, usually the receipt would show the order ID"). Read from the photo when it is handed in
-- (acc/bill-extract.ts); the person can change nothing here and nothing is posted from it. bill_no_key is the number
-- without spaces, dashes or case, the form the check compares (engine conts/already-booked.ts). Older rows stay null.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0498, dry run first.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.staff_receipts
  add column if not exists bill_no text,
  add column if not exists bill_no_key text,
  add column if not exists bill_date date,
  add column if not exists bill_items text;

alter table scm.payment_requests
  add column if not exists bill_no text,
  add column if not exists bill_no_key text,
  add column if not exists bill_date date,
  add column if not exists bill_items text;

alter table scm.staff_receipts drop constraint if exists staff_receipts_bill_len_ck;
alter table scm.staff_receipts add constraint staff_receipts_bill_len_ck
  check (char_length(bill_no) <= 80 and char_length(bill_no_key) <= 80 and char_length(bill_items) <= 500);
alter table scm.payment_requests drop constraint if exists payment_requests_bill_len_ck;
alter table scm.payment_requests add constraint payment_requests_bill_len_ck
  check (char_length(bill_no) <= 80 and char_length(bill_no_key) <= 80 and char_length(bill_items) <= 500);

create index if not exists staff_receipts_bill_no_key_idx on scm.staff_receipts (company_id, bill_no_key) where bill_no_key is not null;
create index if not exists payment_requests_bill_no_key_idx on scm.payment_requests (company_id, bill_no_key) where bill_no_key is not null;
