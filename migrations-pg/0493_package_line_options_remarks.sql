-- REVERSAL: alter table scm.reno_doc_lines drop constraint if exists reno_doc_lines_remark_len_ck;
--   alter table scm.reno_doc_lines drop column if exists remark, drop column if exists variants;
-- Package lines carry a remark and the SKU's option picks (chew, 16 Dec 2026: "add remark function in package", "in package side
-- don't have any option to edit divan"). The same two columns serve every owner of the shared line structure (template,
-- quotation revision, sales order, variation order); only the Packages module writes them for now. variants holds the keys the
-- sales order line card writes (fabricCode, gap, divanHeight, legHeight, seatHeight ...), empty when nothing was picked.
-- A package still holds no price: the picks are the choices, never a surcharge.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0493, dry run first.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.reno_doc_lines
  add column if not exists remark text not null default '',
  add column if not exists variants jsonb not null default '{}'::jsonb;

alter table scm.reno_doc_lines drop constraint if exists reno_doc_lines_remark_len_ck;
alter table scm.reno_doc_lines add constraint reno_doc_lines_remark_len_ck check (char_length(remark) <= 500);
