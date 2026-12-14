-- 0482_tc_si_2612_002_wording: drop "Interior Design" and "refer to attached breakdown" from one issued invoice.
-- Finance, 14 Dec 2026, on the printed sales invoice TC-SI-2612-002 (HOLIDAY DREAMS JOURNEY SDN BHD, SO TC-SO-2610-020,
-- RM 17,995.00, paid): "For The Conts branding invoice, i want to amend the note, remove the 'refer to attached
-- breakdown' for both note and description. 'Interior Design' also remove" -- then "Yes, fix it" for this invoice,
-- whose line the screen locks once issued. New The Conts bills already take the new wording (0481, PR #1724).
--
-- In place, on this invoice only, two plain text replacements:
--   " for Interior Design & Renovation Works"  ->  " for Renovation Works"
--   ", refer to attached breakdown"             ->  ""
-- applied to sales_invoices.notes (and .note where that column exists), its lines' sales_invoice_items.description,
-- and its e-invoice outbox payload when the e-invoice has not gone to LHDN. No amount, account, date or posting moves.
--
-- Pre-checks: exactly one invoice numbered TC-SI-2612-002, not cancelled; its e-invoice (if any) is not SUBMITTED or
-- VALID at LHDN (then the text must not change: that stops it and changes nothing). Run again, it changes nothing; on
-- an empty database it does nothing.
--
-- REVERSAL: the same replacements backwards (" for Renovation Works" -> " for Interior Design & Renovation Works", and
-- the breakdown words put back before the closing bracket), on this invoice only.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0482, dry run first.
-- Afterwards it moves to docs/data-fixes with an APPLIED header, like 0439.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  sid uuid;
  n integer;
  lhdn text;
  touched integer := 0;
  has_note boolean;
begin
  if to_regclass('scm.sales_invoices') is null then
    raise notice '0482: no sales_invoices table (an empty database): nothing to do';
    return;
  end if;
  select count(*) into n from scm.sales_invoices where invoice_number = 'TC-SI-2612-002';
  if n = 0 then
    raise notice '0482: no invoice TC-SI-2612-002 here: nothing to do';
    return;
  end if;
  if n <> 1 then
    raise exception '0482: % invoices are numbered TC-SI-2612-002; expected one. Nothing changed.', n;
  end if;
  select id into sid from scm.sales_invoices where invoice_number = 'TC-SI-2612-002' and upper(status::text) <> 'CANCELLED';
  if sid is null then
    raise exception '0482: TC-SI-2612-002 is cancelled. Nothing changed.';
  end if;
  if to_regclass('scm.acc_einvoice_outbox') is not null then
    select status::text into lhdn from scm.acc_einvoice_outbox where sales_invoice_id = sid and doc_kind = 'INVOICE' limit 1;
    if lhdn::text in ('SUBMITTED', 'VALID') then
      raise exception '0482: TC-SI-2612-002 is % at LHDN; its text must not change. Nothing changed.', lhdn;
    end if;
  end if;

  update scm.sales_invoices
     set notes = replace(replace(notes, ' for Interior Design & Renovation Works', ' for Renovation Works'), ', refer to attached breakdown', '')
   where id = sid and (notes like '%Interior Design & Renovation Works%' or notes like '%, refer to attached breakdown%');
  get diagnostics n = row_count; touched := touched + n;

  select exists (select 1 from information_schema.columns where table_schema = 'scm' and table_name = 'sales_invoices' and column_name = 'note') into has_note;
  if has_note then
    execute $q$
      update scm.sales_invoices
         set note = replace(replace(note, ' for Interior Design & Renovation Works', ' for Renovation Works'), ', refer to attached breakdown', '')
       where id = $1 and (note like '%Interior Design & Renovation Works%' or note like '%, refer to attached breakdown%')$q$ using sid;
    get diagnostics n = row_count; touched := touched + n;
  end if;

  update scm.sales_invoice_items
     set description = replace(replace(description, ' for Interior Design & Renovation Works', ' for Renovation Works'), ', refer to attached breakdown', '')
   where sales_invoice_id = sid and (description like '%Interior Design & Renovation Works%' or description like '%, refer to attached breakdown%');
  get diagnostics n = row_count; touched := touched + n;

  if to_regclass('scm.acc_einvoice_outbox') is not null then
    update scm.acc_einvoice_outbox
       set payload = replace(replace(payload::text, ' for Interior Design & Renovation Works', ' for Renovation Works'), ', refer to attached breakdown', '')::jsonb
     where sales_invoice_id = sid and doc_kind = 'INVOICE' and status not in ('SUBMITTED', 'VALID') and payload is not null
       and (payload::text like '%Interior Design & Renovation Works%' or payload::text like '%, refer to attached breakdown%');
    get diagnostics n = row_count; touched := touched + n;
  end if;

  raise notice '0482: TC-SI-2612-002: % row(s) changed%', touched, case when touched = 0 then ' (already done)' else '' end;
end $$;
