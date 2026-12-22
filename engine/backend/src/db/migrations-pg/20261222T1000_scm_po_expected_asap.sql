-- ----------------------------------------------------------------------------
-- 20261222T1000 -- a purchase order can say its expected delivery is ASAP.
--
-- WHY. CONTS-0138 (Hub, 22 Dec 2026, Operations): the buyer does not always
-- know the delivery date yet, and the form forces a date. Operations asked for
-- an ASAP option instead of a made-up date.
--
-- WHY A NEW COLUMN. scm.purchase_orders.expected_at is a `date`, so it cannot
-- hold the word ASAP. A sentinel date would sort, print and export as a real
-- day. A boolean beside it keeps expected_at a real date or NULL.
--
-- WHAT CHANGES.
--   1. scm.purchase_orders.expected_asap (boolean, NOT NULL, default false).
--      true = the delivery date is not known; expected_at is then NULL.
--      Every existing row gets false, so every existing PO reads as before.
--
-- DEPLOY ORDER. Run this file BEFORE the code that reads expected_asap goes
-- live: the PO list and PO PATCH select the column, so the code fails until
-- the column exists.
-- ----------------------------------------------------------------------------

ALTER TABLE scm.purchase_orders
  ADD COLUMN IF NOT EXISTS expected_asap boolean NOT NULL DEFAULT false;

-- scm.production_orders was created with LIKE scm.purchase_orders, so it does
-- not inherit later columns. The shared PO header select reads it there too.
ALTER TABLE scm.production_orders
  ADD COLUMN IF NOT EXISTS expected_asap boolean NOT NULL DEFAULT false;
