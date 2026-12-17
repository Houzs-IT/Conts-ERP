-- Quotation remarks merged into the item: split them back out. Ready to run, NOT applied. Kept here, not in
-- migrations-pg, so no migrate run picks it up by itself.
--
-- Why: the quotation form (cloned from the sales order form, 6 Nov 2026) saved each line's Remarks box as
-- "item - remark" in reno_doc_lines.description and opened every line with an empty Remarks box, so a saved remark could
-- no longer be amended (Mr Meng Keat, QT-2612-018). The form now keeps the remark in reno_doc_lines.remark (migration
-- 0495); this moves the old ones there.
--
-- Which lines: ITEM lines on the current revision of the 24 draft quotations below, whose description is the product's
-- own text (mfg_products.name or .description, optionally followed by " - @ <room>") then " - " and more. The longest
-- such product text is the item; the rest, without leading dashes and spaces, becomes the remark. Text staff typed into
-- the item themselves (sizes, rooms) moves too: the PDF prints "item - remark", so every PDF reads as before.
-- Left out (17 Dec 2026): the 7 accepted quotations already made into sales orders (QT-2611-018, 019, 028, 033,
-- 034, QT-2612-003, 013) and QT-2611-024, already sent to the customer. A frozen revision, a line that already has a
-- remark, or a remark over the 500-character limit is never touched.
--
-- Counted on production on 17 Dec 2026 (read only): about 788 such lines on these 24 quotations. The same split, run
-- read only on QT-2612-018 that day, was checked line by line and found right.
--
-- Safety: every changed line's old description and remark go into scm.data_fix_quote_remark_split first, in the same
-- transaction. Run again it changes nothing (a split line has a remark). Undo: 2026-12-17-quotation-remark-split-undo.sql.
--
-- APPLY: after migration 0495 is on production. Copy this file into migrations-pg under the next free number, merge,
-- then the GitHub workflow "Apply migrations to production" with only=<that number>, dry run first. Afterwards move the
-- file back here with a note.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'scm' and table_name = 'reno_doc_lines' and column_name = 'remark') then
    raise exception 'scm.reno_doc_lines.remark is missing: apply migration 0495 first';
  end if;
end $$;

create table if not exists scm.data_fix_quote_remark_split (
  line_id uuid primary key,
  quotation text not null,
  description_before text not null,
  remark_before text not null,
  description_after text not null,
  remark_after text not null,
  applied_at timestamptz not null default now()
);

with target_quotations as (
  select r.id as revision_id, coalesce(r.doc_no, q.quote_no) as quotation
  from scm.reno_quotations q
  join scm.reno_quotation_revisions r on r.quotation_id = q.id and r.rev_no = q.current_rev
  where q.status = 'DRAFT' and q.locked_at is null and r.frozen_at is null
    and coalesce(r.doc_no, q.quote_no) in (
      'QT-2611-017','QT-2611-021','QT-2611-023','QT-2611-025','QT-2611-026','QT-2611-029','QT-2611-032','QT-2611-035',
      'QT-2611-045','QT-2612-001','QT-2612-004','QT-2612-005','QT-2612-006','QT-2612-007','QT-2612-008','QT-2612-009',
      'QT-2612-010','QT-2612-011','QT-2612-012','QT-2612-014','QT-2612-015','QT-2612-016','QT-2612-017','QT-2612-018'
    )
),
split as (
  select l.id as line_id, t.quotation, l.description, l.remark, best.base,
         regexp_replace(substr(trim(l.description), length(best.base) + 4), '^[\s-]+', '') as remark_found
  from target_quotations t
  join scm.reno_doc_sections s on s.revision_id = t.revision_id
  join scm.reno_doc_lines l on l.section_id = s.id and l.kind = 'ITEM' and l.remark = ''
  cross join lateral (
    select candidate.base
    from scm.mfg_products p
    cross join lateral unnest(array[
      nullif(trim(p.name), '') || ' - @ ' || trim(l.room),
      nullif(trim(p.description), '') || ' - @ ' || trim(l.room),
      nullif(trim(p.name), ''),
      nullif(trim(p.description), '')
    ]) as candidate(base)
    where p.code = l.item_code and p.company_id = l.company_id
      and candidate.base is not null and left(trim(l.description), length(candidate.base) + 3) = candidate.base || ' - '
    order by length(candidate.base) desc
    limit 1
  ) best
),
kept as (
  insert into scm.data_fix_quote_remark_split (line_id, quotation, description_before, remark_before, description_after, remark_after)
  select line_id, quotation, description, remark, base, remark_found
  from split
  where remark_found <> '' and char_length(remark_found) <= 500
  on conflict (line_id) do nothing
  returning line_id, description_after, remark_after
)
update scm.reno_doc_lines l
set description = kept.description_after, remark = kept.remark_after, updated_at = now()
from kept
where l.id = kept.line_id;

do $$
declare
  split_lines int;
  split_quotations int;
begin
  select count(*), count(distinct quotation) into split_lines, split_quotations from scm.data_fix_quote_remark_split;
  raise notice 'Quotation remark split: % lines on % quotations hold their remark apart from the item', split_lines, split_quotations;
end $$;
