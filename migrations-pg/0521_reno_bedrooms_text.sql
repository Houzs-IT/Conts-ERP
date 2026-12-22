-- REVERSAL: alter table scm.mfg_sales_orders drop constraint mfg_sales_orders_bedrooms_text_check, drop column bedrooms_text; alter table public.projects drop constraint projects_bedrooms_text_check, drop column bedrooms_text;
-- Bedrooms as typed (CONTS-0127): "2", or "1+1" for one bedroom and a study. bedrooms stays the whole count that the
-- room sections, the layouts and the pricing read; this column keeps the typed text so 1+1 is not shown as 2.
-- Null on every row today, so each existing project and order keeps its meaning (its count). Pre-migration engines do
-- not write it (bedroomsTextReady in services/renovation/customerProperty.ts).
alter table public.projects add column bedrooms_text text,
  add constraint projects_bedrooms_text_check check (bedrooms_text is null or bedrooms_text ~ '^[0-9]{1,2}(\+[0-9]{1,2})?$');
alter table scm.mfg_sales_orders add column bedrooms_text text,
  add constraint mfg_sales_orders_bedrooms_text_check check (bedrooms_text is null or bedrooms_text ~ '^[0-9]{1,2}(\+[0-9]{1,2})?$');
