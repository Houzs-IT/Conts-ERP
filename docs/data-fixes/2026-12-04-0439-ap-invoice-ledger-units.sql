-- APPLIED to production on 4 Dec 2026 as migration 0439, with 0438 (migrate-production.yml, --only=0438,0439). Kept
-- here, not in migrations-pg: a one-off fix of production rows; public.pos_migrations keeps its row. Checked after: the
-- 24 debit lines of the eight bills' journals all name their unit (none did before), RM 3,962.00 in all as before; the
-- General Ledger shows them, e.g. TC-API-2611-109's four lines (JE-2611-0946) on M VERTICA D-18-03.
--
-- 0439_ap_invoice_ledger_units: give the ledger lines of eight posted AP invoices the unit their bill lines name.
-- chew, 4 Dec 2026, on the General Ledger: "我要显示每笔还的钱的 unit 和 project", and "我的 AP invoice 应该也会写着 unit".
--
-- An AP invoice's Rental line names its unit (scm.ap_invoice_lines.unit_id, from its payment request, 0329), but the
-- posting dropped it: acc/rules.ts apInvoiceLines never passed unitId on, so the expense leg reached the ledger with no
-- unit, unlike a voucher's (pvLines). The same pull request fixes the posting; this fills in the 24 lines already posted
-- (RM 3,962.00 in all):
--   TC-API-2610-028  JE-2610-1037  lines 1-5  900-T006  D-25-13, MK2-27-16, C-30-10 (A), C-16-09, A-40-05
--   TC-API-2611-065  JE-2611-0557  line 1     650-0050  SS2 213
--   TC-API-2611-081  JE-2611-0754  lines 1-2  900-T002, 650-0050  A-33A-09 (2)
--   TC-API-2611-109  JE-2611-0946  lines 1-4  650-0120  D-18-03
--   TC-API-2611-110  JE-2611-0947  lines 1-2  650-0120  D-18-03
--   TC-API-2611-111  JE-2611-0948  lines 1-6  650-0120  B-22-03A
--   TC-API-2611-112  JE-2611-0949  line 1     650-0120  SS2 213
--   TC-API-2612-010  JE-2612-0065  lines 1-3  650-0050  SS2 213
-- Only unit_id changes. No amount, account, date, department or project moves, so no balance, trial balance or profit
-- and loss figure changes. A ledger line's unit never reaches an owner statement (chew, 2 Nov 2026, answer A: the unit
-- is kept on the finance side); charging an owner stays a separate, deliberate step.
--
-- Pre-checks, as found on 4 Dec 2026: each line is the debit leg of its bill's only journal (source API, posted, not
-- reversed), with the bill line's account and amount, on Rental, and has no unit; its bill line (same line number) names
-- that unit. One that changed stops it. On an empty database (none of the lines is there) nothing changes, and run again
-- it changes nothing.
--
-- REVERSAL: update scm.journal_entry_lines set unit_id = null where id in (the 24 ids below);
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0439, dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create temp table ap_ledger_units (jel_id uuid, je_no text, line_no integer, account_code text, debit_sen integer, unit_id text) on commit drop;
insert into ap_ledger_units values
  ('71c60b04-954b-4c3f-9efd-136087572f66', 'JE-2610-1037', 1, '900-T006', 18800, 'hp-unit-6a59d3113f03f303bc30c2fd'),
  ('ded29743-eb5f-4807-83ef-60c85cec5988', 'JE-2610-1037', 2, '900-T006', 18800, 'hp-unit-691aac0b7c036403933e82ee'),
  ('6c7518a6-6b5d-4eb3-9d4b-02081e741fd4', 'JE-2610-1037', 3, '900-T006', 10000, 'hp-unit-6a4b2f1365f71003c10d920e'),
  ('18e4603c-75c7-4e4f-bbf1-d04738436270', 'JE-2610-1037', 4, '900-T006', 18800, 'hp-unit-6a54ccc9ee01c103b936f5a3'),
  ('d97c7d1c-e432-4abb-94f9-76a7d03f1f52', 'JE-2610-1037', 5, '900-T006', 18800, 'hp-unit-6a2fb52529bac403bdf27578'),
  ('8e772780-4704-49e0-b052-ebcc3d78b042', 'JE-2611-0557', 1, '650-0050', 15000, 'wb-unit-ss2-213'),
  ('aa3d4af3-662c-46ff-a42b-80e9a29613cf', 'JE-2611-0754', 1, '900-T002', 15000, '12af780f-a1ac-4b5f-b178-c528c7616a70'),
  ('24a53b5a-5d83-4b06-bb18-bb94ea7a1c22', 'JE-2611-0754', 2, '650-0050', 35000, '12af780f-a1ac-4b5f-b178-c528c7616a70'),
  ('a1e444ef-67a4-4ccd-a405-817e026b8477', 'JE-2611-0946', 1, '650-0120', 36000, 'hp-unit-691ae9267c0364039382b688'),
  ('59c3d1f6-1f9d-47e0-a5f1-daf38c7effc1', 'JE-2611-0946', 2, '650-0120', 16000, 'hp-unit-691ae9267c0364039382b688'),
  ('4ecc487d-7c04-441d-a8db-d54987d8e3a5', 'JE-2611-0946', 3, '650-0120', 30000, 'hp-unit-691ae9267c0364039382b688'),
  ('c7dcccbe-c9e0-40f5-84bb-557ab4e85408', 'JE-2611-0946', 4, '650-0120', 13000, 'hp-unit-691ae9267c0364039382b688'),
  ('201ec235-60ee-4dd6-82e5-132d3dfbfbc9', 'JE-2611-0947', 1, '650-0120', 12000, 'hp-unit-691ae9267c0364039382b688'),
  ('0930ee6f-cbfc-490a-b193-56e929a98b7c', 'JE-2611-0947', 2, '650-0120', 11000, 'hp-unit-691ae9267c0364039382b688'),
  ('261c5d08-a82a-46c1-9988-1e062222b00e', 'JE-2611-0948', 1, '650-0120', 12000, 'hp-unit-69169ed0ae109b29b2bb83c2'),
  ('0873642a-a2dc-4bc5-a1dd-0b7192c45a4b', 'JE-2611-0948', 2, '650-0120', 10000, 'hp-unit-69169ed0ae109b29b2bb83c2'),
  ('dfd9104a-b2e7-4a06-8fb9-a01cf047ac36', 'JE-2611-0948', 3, '650-0120', 14000, 'hp-unit-69169ed0ae109b29b2bb83c2'),
  ('8c95d25f-a2c8-4dce-903e-cf40c7628f18', 'JE-2611-0948', 4, '650-0120', 12000, 'hp-unit-69169ed0ae109b29b2bb83c2'),
  ('85e21dab-2ae0-44fd-b945-71a46885b789', 'JE-2611-0948', 5, '650-0120', 18000, 'hp-unit-69169ed0ae109b29b2bb83c2'),
  ('92260b01-8617-4cca-bcde-5255081d3ce2', 'JE-2611-0948', 6, '650-0120', 15000, 'hp-unit-69169ed0ae109b29b2bb83c2'),
  ('ba15ac5b-e5b7-488b-a9df-5dfdb8733619', 'JE-2611-0949', 1, '650-0120', 28000, 'wb-unit-ss2-213'),
  ('59b05e80-c852-45ab-ab11-ae17911c618d', 'JE-2612-0065', 1, '650-0050', 12000, 'wb-unit-ss2-213'),
  ('3efedf79-464f-4e5b-a504-fd0c800ea13f', 'JE-2612-0065', 2, '650-0050', 6000, 'wb-unit-ss2-213'),
  ('32ab7517-f443-4c33-8d0e-5b1fb0117603', 'JE-2612-0065', 3, '650-0050', 1000, 'wb-unit-ss2-213');

do $$
declare
  bad text;
  n integer;
begin
  if not exists (select 1 from journal_entry_lines l join ap_ledger_units f on f.jel_id = l.id) then
    raise notice '0439: none of the 24 ledger lines is here (an empty database): nothing to do';
    return;
  end if;
  if (select count(*) from journal_entry_lines l join ap_ledger_units f on f.jel_id = l.id and l.unit_id = f.unit_id) = 24 then
    raise notice '0439: already done by this fix: nothing to do';
    return;
  end if;
  if (select count(*) from ap_ledger_units) <> 24 or (select sum(debit_sen) from ap_ledger_units) <> 396200 then
    raise exception '0439: the list is not the 24 lines of RM 3,962.00';
  end if;

  -- Each line as found on 4 Dec 2026: the debit leg of its bill's only journal, Rental, with no unit (or this one).
  select string_agg(f.je_no || ' line ' || f.line_no || coalesce(' (' || j.source_type || ' ' || coalesce(j.source_doc_no, '-')
                    || ', ' || l.account_code || ' ' || l.debit_sen || '/' || l.credit_sen || ', ' || coalesce(l.department, '-')
                    || ', unit ' || coalesce(l.unit_id, 'none') || case when j.reversed then ', reversed' else '' end || ')', ' (not there)'), ', ')
    into bad
    from ap_ledger_units f
    left join journal_entry_lines l on l.id = f.jel_id
    left join journal_entries j on j.id = l.journal_entry_id
   where l.id is null or j.je_no is distinct from f.je_no or j.source_type is distinct from 'API' or not j.posted or j.reversed
      or l.line_no is distinct from f.line_no or l.account_code is distinct from f.account_code
      or l.debit_sen is distinct from f.debit_sen or l.credit_sen <> 0 or l.department is distinct from 'rental'
      or (l.unit_id is not null and l.unit_id <> f.unit_id);
  if bad is not null then raise exception '0439: the ledger lines are not as checked on 4 Dec 2026: %', bad; end if;

  -- Each bill: its only journal is this one, and its line of the same number names the unit, account and amount.
  select string_agg(distinct f.je_no || ' ' || coalesce(j.source_doc_no, '-'), ', ') into bad
    from ap_ledger_units f
    join journal_entry_lines l on l.id = f.jel_id
    join journal_entries j on j.id = l.journal_entry_id
   where (select count(*) from journal_entries j2
           where j2.company_id = j.company_id and j2.source_doc_no = j.source_doc_no and j2.source_type in ('API', 'API_REVERSAL')) <> 1
      or not exists (select 1 from ap_invoices i join ap_invoice_lines bl on bl.invoice_id = i.id
                      where i.company_id = j.company_id and i.invoice_number = j.source_doc_no and bl.line_no = f.line_no
                        and bl.unit_id = f.unit_id and bl.debit_account_code = f.account_code and bl.amount_sen = f.debit_sen
                        and coalesce(bl.department, 'rental') = 'rental');
  if bad is not null then raise exception '0439: the bill no longer names this unit, or was posted again: %', bad; end if;

  update journal_entry_lines l set unit_id = f.unit_id from ap_ledger_units f where l.id = f.jel_id and l.unit_id is null;

  -- After: all 24 carry their unit; nothing else on them moved.
  select count(*) into n
    from journal_entry_lines l join ap_ledger_units f on f.jel_id = l.id
   where l.unit_id = f.unit_id and l.debit_sen = f.debit_sen and l.credit_sen = 0 and l.account_code = f.account_code;
  if n <> 24 then raise exception '0439: not done as planned (% of 24)', n; end if;
end $$;
