-- REVERSAL: drop index if exists scm.idx_delivery_return_items_do_item_id;
-- The renovation board's delivered quantity looks up returns by do_item_id once per sales order line, and the column
-- had no index. Production already has it (made by hand in the SQL editor on 4 Dec 2026), so there this is a no-op.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0434 (a no-op there).
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create index if not exists idx_delivery_return_items_do_item_id
  on scm.delivery_return_items (do_item_id);
