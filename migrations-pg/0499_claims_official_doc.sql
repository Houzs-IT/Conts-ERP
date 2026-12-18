-- REVERSAL: drop index if exists scm.staff_receipts_official_doc_idx; drop index if exists scm.payment_requests_official_doc_idx;
--   alter table scm.staff_receipt_files drop column if exists official_doc; alter table scm.payment_request_files drop column if exists official_doc;
--   alter table scm.staff_receipts drop constraint if exists staff_receipts_official_doc_ck, drop column if exists official_doc,
--     drop column if exists official_doc_note, drop column if exists official_doc_at, drop column if exists official_doc_by;
--   alter table scm.payment_requests drop constraint if exists payment_requests_official_doc_ck, drop column if exists official_doc,
--     drop column if exists official_doc_note, drop column if exists official_doc_at, drop column if exists official_doc_by;
-- A formal invoice still owed on a payment request, a claim or a petty cash receipt (chew, 18 Dec 2026: anyone who sends
-- something with no formal invoice must see it once finance marks it, on a tab of My claims where they send it; finance
-- then sees it came). The three states the AP invoice and the payment voucher already carry (official_doc, Houzs's
-- schema): OWED when finance marks it, RECEIVED when the person sends the formal invoice, CHECKED when finance accepts
-- it. official_doc_note is what finance wrote when marking; official_doc_at and official_doc_by the last change and who
-- made it. A file sent as the formal invoice is flagged on its own row. A request whose AP invoice is still a quotation
-- once paid in full counts as owed with no mark (engine conts/formal-invoice.ts). Older rows stay null.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0499_claims_official_doc, dry run first.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.payment_requests
  add column if not exists official_doc text,
  add column if not exists official_doc_note text,
  add column if not exists official_doc_at timestamptz,
  add column if not exists official_doc_by text;

alter table scm.staff_receipts
  add column if not exists official_doc text,
  add column if not exists official_doc_note text,
  add column if not exists official_doc_at timestamptz,
  add column if not exists official_doc_by text;

alter table scm.payment_requests drop constraint if exists payment_requests_official_doc_ck;
alter table scm.payment_requests add constraint payment_requests_official_doc_ck
  check ((official_doc is null or official_doc in ('OWED', 'RECEIVED', 'CHECKED'))
    and char_length(official_doc_note) <= 300 and char_length(official_doc_by) <= 200);
alter table scm.staff_receipts drop constraint if exists staff_receipts_official_doc_ck;
alter table scm.staff_receipts add constraint staff_receipts_official_doc_ck
  check ((official_doc is null or official_doc in ('OWED', 'RECEIVED', 'CHECKED'))
    and char_length(official_doc_note) <= 300 and char_length(official_doc_by) <= 200);

alter table scm.payment_request_files add column if not exists official_doc boolean not null default false;
alter table scm.staff_receipt_files add column if not exists official_doc boolean not null default false;

create index if not exists payment_requests_official_doc_idx on scm.payment_requests (company_id, requester_user_id)
  where official_doc in ('OWED', 'RECEIVED');
create index if not exists staff_receipts_official_doc_idx on scm.staff_receipts (company_id, submitter_user_id)
  where official_doc in ('OWED', 'RECEIVED');
