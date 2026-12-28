-- 0554_formal_invoice_read: what the bill reader read on the formal invoice sent for a payment request (finance, 28 Dec
-- 2026: a Check button on the Formal invoices tab turns the AP invoice's quotation into the invoice). The invoice's number,
-- date and total are shown beside the button; keeping them means each paper is read once, not on every visit.
--
-- scm.payment_requests.official_doc_read: { files, kind, number, date, totalSen, currency }; `files` names the papers read,
-- so one sent again is read again. Written by engine/backend/src/conts/formal-invoice-check.ts; null until then.
-- Additive: one nullable column, no row is changed.
--
-- REVERSAL (revert the code first): alter table scm.payment_requests drop column if exists official_doc_read;
--   notify pgrst, 'reload schema';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0554_formal_invoice_read, the
-- dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.payment_requests add column if not exists official_doc_read jsonb;

notify pgrst, 'reload schema';
