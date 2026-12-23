-- 0520_scm_po_expected_asap: a purchase order can say its expected delivery is ASAP (CONTS-0138, Hub, 22 Dec 2026,
-- Operations: the buyer does not always know the delivery date, and the form forces one).
--
-- Why a new column: scm.purchase_orders.expected_at is a date, so it cannot hold the word ASAP. A sentinel date would
-- sort, print and export as a real day. A boolean beside it keeps expected_at a real date or NULL.
--
-- What changes:
--   1. scm.purchase_orders.expected_asap (boolean, NOT NULL, default false). true = the delivery date is not known;
--      expected_at is then NULL. Every existing row gets false, so every existing PO reads as before.
--   2. scm.production_orders.expected_asap, the same column. That table was made with LIKE scm.purchase_orders, so it
--      does not inherit later columns, and the shared PO header select reads it there too.
--
-- Already run by hand on production (reported by YH). ADD COLUMN IF NOT EXISTS makes a re-run a no-op.
--
-- Deploy order: run this before the code that reads expected_asap goes live. The PO list, the production order reads
-- and the PO PATCH select the column, so they fail until it exists.
--
-- REVERSAL: alter table scm.production_orders drop column if exists expected_asap;
-- REVERSAL: alter table scm.purchase_orders drop column if exists expected_asap;

alter table scm.purchase_orders
  add column if not exists expected_asap boolean not null default false;

alter table scm.production_orders
  add column if not exists expected_asap boolean not null default false;
