-- REVERSAL: alter table scm.mfg_sales_order_items drop column measure, drop column measure_uom, drop column measure_rate_sen;
--           alter table scm.so_amendment_lines drop column new_measure;
-- A sales order line can be a decimal size like 20.5 FT (owner, 2 Dec 2026, option A). qty stays a whole number: a
-- measured line is one piece whose unit_price_sen is measure x rate. These columns keep the size, its unit and the rate
-- per unit, to show and edit the line and to cost the PO that buys it (engine/backend/src/scm/lib/so-line-measure.ts).
-- An amendment line carries the size it asks for in new_measure. All nullable: a line with no measure is a count, as before.
set local search_path = scm, public, extensions;

alter table scm.mfg_sales_order_items
  add column if not exists measure numeric(12,3) check (measure is null or measure > 0),
  add column if not exists measure_uom text,
  add column if not exists measure_rate_sen integer;

alter table scm.so_amendment_lines
  add column if not exists new_measure numeric(12,3) check (new_measure is null or new_measure > 0);
