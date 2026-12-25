-- REVERSAL: recreate the view as 0207 left it (create or replace cannot drop columns):
--   drop view scm.v_gl_entries; then 0207's "create or replace view scm.v_gl_entries" block, then
--   grant all on scm.v_gl_entries to pos_app, service_role; (scm_engine owns it), and notify pgrst, 'reload schema';
--
-- General Ledger (chew, 4 Dec 2026): "这个 general ledger 这边，我要显示每笔还的钱的 unit 和 project". Each ledger line
-- already keeps both: unit_id (0194, the Property OS unit a Rental cost was paid for, public.conts_units.id) and
-- project_id (the renovation project, public.projects.id). The General Ledger reads the ledger through this view, so it
-- gains the two columns last; the rest is 0207's, unchanged (checked against production 4 Dec 2026: the same text, owned
-- by scm_engine, no view depends on it). create or replace keeps its grants. Read only.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0438, dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create or replace view scm.v_gl_entries as
 select l.id as line_id,
    j.je_no,
    j.entry_date,
    j.source_type,
    j.source_doc_no,
    l.line_no,
    l.account_code,
    a.account_name,
    a.account_type,
    l.debit_sen,
    l.credit_sen,
    l.party_type,
    l.party_code,
    l.party_name,
    l.notes,
    j.posted,
    j.posted_at,
    j.company_id,
    j.reversed,
    j.reversed_by_je,
    l.department,
    l.sub_department_id,
    l.unit_id,
    l.project_id
   from scm.journal_entry_lines l
     join scm.journal_entries j on j.id = l.journal_entry_id
     join scm.accounts a on a.account_code = l.account_code and a.company_id = j.company_id
  where j.posted = true
  order by j.entry_date desc, j.je_no desc, l.line_no;

notify pgrst, 'reload schema';
