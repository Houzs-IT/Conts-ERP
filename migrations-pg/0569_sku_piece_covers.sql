-- REVERSAL (revert the code first): select demo.drop_views(); alter table scm.mfg_products drop column piece_covers, drop column piece_covers_unit; select demo.sync();
-- How much one piece of a raw material SKU covers, e.g. 24 sqft for a ceiling board. Raw material formulas divide by it.
-- Two nullable columns, filled together or not at all. Additive: no existing row changes.
-- APPLY before the engine code that reads them: the SKU list selects both columns.
select demo.drop_views();
set local lock_timeout = '5s';

alter table scm.mfg_products
  add column piece_covers numeric(12,3) check (piece_covers > 0),
  add column piece_covers_unit text check (piece_covers_unit in ('sqft', 'ft', 'm')),
  add constraint mfg_products_piece_covers_pair check ((piece_covers is null) = (piece_covers_unit is null));

notify pgrst, 'reload schema';
select demo.sync();
