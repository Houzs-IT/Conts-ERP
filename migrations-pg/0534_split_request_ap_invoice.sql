-- 0534_split_request_ap_invoice: one payment request may be booked as two AP invoices (finance, 24 Dec 2026: "provide me
-- the option to split bill, so that i can create 2 ap invoices"), when the requester sent two invoices under one request.
--
-- scm.ap_invoices.request_part: 1 or 2 on a bill made by splitting its request, null on every other bill. Both parts name
-- the request (payment_request_id); the request's own ap_invoice_id stays on one of them.
-- ap_invoices_payment_request_live: still one live bill per request and part, so two clicks cannot raise two; a bill that
-- is not a part counts as part 1.
--
-- The engine writes it (engine/backend/src/conts/request-bills.ts, request-ap-invoice.ts); nothing is booked by this file.
--
-- REVERSAL (revert the code first; cancel the second bill of every split request, or the index cannot be built):
--   drop index if exists scm.ap_invoices_payment_request_live;
--   create unique index ap_invoices_payment_request_live on scm.ap_invoices (payment_request_id)
--     where payment_request_id is not null and status <> 'CANCELLED';
--   alter table scm.ap_invoices drop column if exists request_part;
--   notify pgrst, 'reload schema';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0534_split_request_ap_invoice,
-- the dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.ap_invoices
  add column if not exists request_part smallint;
alter table scm.ap_invoices drop constraint if exists ap_invoices_request_part;
alter table scm.ap_invoices add constraint ap_invoices_request_part
  check (request_part is null or (request_part in (1, 2) and payment_request_id is not null));

drop index if exists scm.ap_invoices_payment_request_live;
create unique index ap_invoices_payment_request_live on scm.ap_invoices (payment_request_id, (coalesce(request_part, 1)))
  where payment_request_id is not null and status <> 'CANCELLED';

notify pgrst, 'reload schema';
