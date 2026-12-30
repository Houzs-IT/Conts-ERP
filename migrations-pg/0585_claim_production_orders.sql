-- REVERSAL (revert the code first): drop index scm.staff_receipt_lines_production_order_idx;
--   alter table scm.staff_receipt_lines drop column production_order_id;
--
-- One Claim to Me can pay several production orders (finance, 30 Dec 2026: a Grab trip for outside workers is a
-- production order of its own, and one claim pays all of a worker's trips). Each line names the production order it
-- paid, as purchase_order_id (0491) names a purchase order, so the same trip is not claimed twice. A uuid without a
-- foreign key, as that one is: the engine checks it against the company's production orders.
--
-- Additive only: one column and one index, no row changes. The table's grants cover the new column.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0585, the dry run first.
-- The engine that reads it does not publish while this is pending.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.staff_receipt_lines
  add column if not exists production_order_id uuid;
create index if not exists staff_receipt_lines_production_order_idx on scm.staff_receipt_lines (production_order_id) where production_order_id is not null;

notify pgrst, 'reload schema';
