-- REVERSAL: alter table scm.staff_receipts drop column purchase_order_id, drop column supplier_id;
-- A Claim to Me names the supplier and the PO it paid for, as a Direct pay request does (chew, 2 Dec 2026: Claim to me
-- should be able to choose a PO, working the same as Direct pay). The money still goes back to the person who paid
-- (their department's petty cash, or finance's transfer); the PO's project fills the claim's lines that name none, and
-- finance sees the PO number beside the claim, as beside a request.
--   scm.staff_receipts.supplier_id        the supplier on the list the receipt is from; null when not picked
--   scm.staff_receipts.purchase_order_id  the PO the receipt paid for; null when not against a PO
-- Both are uuids without a foreign key, as scm.payment_requests.supplier_id and purchase_order_id are; the engine
-- checks them against the company's suppliers and POs when a claim is handed in. The table's grants (all, to
-- service_role and pos_app: 0178) cover the new columns.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0424, dry run first,
-- before the engine code that writes these columns merges.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.staff_receipts
  add column if not exists supplier_id uuid,
  add column if not exists purchase_order_id uuid;

create index if not exists staff_receipts_purchase_order_idx on scm.staff_receipts (purchase_order_id) where purchase_order_id is not null;

notify pgrst, 'reload schema';
