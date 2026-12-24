-- REVERSAL: alter table scm.mfg_sales_order_items drop constraint if exists mfg_so_items_buying_note_len_ck;
--   alter table scm.mfg_sales_order_items drop column if exists buying_note;
-- The designer's buying note on a sales order line (YH, 23 Dec 2026): which paint colour, which sofa in which colour,
-- which partition, which light. Purchasing sometimes cannot tell which option to buy from the order alone. The note
-- sits on the order line, so every PO line made from it (purchase_order_items.so_item_id) shows the same note, and it
-- locks once a PO buys the line. Apart from `remark`, which the customer reads on the printed order.
-- APPLY: staging only for now, through the GitHub workflow "Apply migrations to staging" run on the staging branch.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.mfg_sales_order_items
  add column if not exists buying_note text not null default '';

alter table scm.mfg_sales_order_items drop constraint if exists mfg_so_items_buying_note_len_ck;
alter table scm.mfg_sales_order_items add constraint mfg_so_items_buying_note_len_ck check (char_length(buying_note) <= 500);
