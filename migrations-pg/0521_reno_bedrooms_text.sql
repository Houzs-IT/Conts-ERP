-- REVERSAL: alter table scm.reno_quotation_revisions drop column bedrooms_text; alter table scm.mfg_sales_orders drop column bedrooms_text; alter table public.projects drop column bedrooms_text;
-- Bedrooms as typed: "2", or "1+1" for one bedroom and a study. bedrooms stays the whole count that the room sections
-- and layouts read; this column keeps the typed text so 1+1 is not shown as 1 or 2. Null on every row today: those keep
-- showing their count. An engine without these columns does not write them.
alter table public.projects add column bedrooms_text text,
  add constraint projects_bedrooms_text_check check (bedrooms_text is null or bedrooms_text ~ '^[0-9]{1,2}(\+[0-9]{1,2})?$');
alter table scm.mfg_sales_orders add column bedrooms_text text,
  add constraint mfg_sales_orders_bedrooms_text_check check (bedrooms_text is null or bedrooms_text ~ '^[0-9]{1,2}(\+[0-9]{1,2})?$');
alter table scm.reno_quotation_revisions add column bedrooms_text text,
  add constraint reno_quotation_revisions_bedrooms_text_check check (bedrooms_text is null or bedrooms_text ~ '^[0-9]{1,2}(\+[0-9]{1,2})?$');
