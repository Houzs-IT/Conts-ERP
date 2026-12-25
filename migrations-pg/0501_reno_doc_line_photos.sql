-- REVERSAL: alter table scm.reno_doc_lines drop column if exists photo_urls;
-- A quotation line keeps its photos like a sales order or purchase order line does. They are R2 keys under reno-lines/<company>/,
-- carried onto the sales order line when the quotation is converted, and from there to the PO.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0501, dry run first.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.reno_doc_lines
  add column if not exists photo_urls text[] not null default '{}';
