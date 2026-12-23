-- REVERSAL: alter table scm.reno_doc_lines drop constraint if exists reno_doc_lines_remark_len_ck;
--   alter table scm.reno_doc_lines drop column if exists remark;
-- A quotation line keeps its Remarks box apart from the item (Mr Meng Keat, QT-2612-018, 17 Dec 2026: "everytime i write in
-- remark column and saved, then i want to edit, all the things i written in remark will all go into item and i cannot
-- amend"). The form joined the remark onto the description on save; it now saves it here, and a quotation made into a
-- sales order carries it onto the order line's remark. Every owner of the shared line structure gets the column; the
-- printed document still reads "item - remark".
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0495, dry run first. Then
-- docs/data-fixes/2026-12-17-quotation-remark-split.sql moves the remarks already merged into the item.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.reno_doc_lines
  add column if not exists remark text not null default '';

alter table scm.reno_doc_lines drop constraint if exists reno_doc_lines_remark_len_ck;
alter table scm.reno_doc_lines add constraint reno_doc_lines_remark_len_ck check (char_length(remark) <= 500);
