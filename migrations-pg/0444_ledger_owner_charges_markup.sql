-- 0444_ledger_owner_charges_markup: Charge owner may charge a payment's owners more than the payment, a markup (chew,
-- 4 Dec 2026, on TC-API-2611-109, an aircon service of RM 160.00 whose owner was to pay RM 240.00: "这个我要可以markup").
-- And an additional deduction it makes says only "Additional Deduction" on the owner's statement, not what was paid
-- for ("O2可以list， deduction 不要detail").
--
-- 0440 charged a line's owners no more than the line, and refused the rest ("The owners are charged no more than the
-- line"). That check goes: what finance types is what the owner is charged. Everything else stays as 0440 has it: only a
-- posted, unreversed debit on 650-0120 of a PV, API or ACJ from November 2026; not a staff claim's voucher; not a unit
-- whose owner already pays the payment request back; a unit with an owner; an amount above RM 0.00; and the take-backs
-- on removal. The O2 charge or the deduction is the amount charged, as before.
--
-- What the owner reads: an O2 charge keeps 0440's words, what was paid for and the document ("Paid by the company,
-- recovered from the owner: SERVICE CHARGE NOV26 (HPV-2611-082)"). A deduction's description is "Additional Deduction",
-- the owner's report's own name for the row it goes in, so the owner portal shows no second line under it
-- (statementTerms.ts lineDetail); its reference stays the document's number, for finance to find it. Deductions made
-- before 0444 keep their words.
--
--   scm.ledger_owner_charge_trigger()   0440's, without the check on the line's total, and a deduction's description
--                                       "Additional Deduction".
--
-- REVERSAL: apply 0440's scm.ledger_owner_charge_trigger() again (that function only). Charges made above their line
--   meanwhile stay; remove them in Charge owner if they must go. Deductions made meanwhile keep "Additional Deduction".
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0444, dry run first.

set local lock_timeout = '5s';

create or replace function scm.ledger_owner_charge_trigger()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  ln record;
  v_owner text;
  v_day text;
  v_what text;
  v_by text;
  v_id text;
  v_stamp text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if tg_op = 'DELETE' then
    if old.adjustment_id is not null then
      delete from pos.owner_adjustments a
       where a.id = old.adjustment_id and a.state = 'open'
         and (a.statement_id is null or exists (select 1 from pos.owner_statements s where s.id = a.statement_id and s.state = 'provisional'))
         and not exists (select 1 from pos.owner_report_locks k where k.stage = 'o2'
                           and k.frozen->'adjustments' @> jsonb_build_array(jsonb_build_object('id', a.id)));
      if not found and exists (select 1 from pos.owner_adjustments a where a.id = old.adjustment_id) then
        raise exception 'The O2 charge is on a closed owner statement or kept by a lock, so it stays. Change it on the owner''s statement.'
          using errcode = 'P0001';
      end if;
    end if;
    if old.expense_id is not null then
      delete from pos.expenses e
       where e.id = old.expense_id
         and not exists (select 1 from pos.owner_report_locks k where k.stage in ('cleaning', 'utilities', 'additional')
                           and k.frozen->'costs' @> jsonb_build_array(jsonb_build_object('id', e.id)))
         and not exists (select 1 from pos.units u join pos.owner_statements s on s.owner_id = u.owner_id
                          where u.id = e.unit_id and s.state in ('finalised', 'sent', 'paid')
                            and substr(s.period_start::text, 1, 7) = e.deduct_month);
      if not found and exists (select 1 from pos.expenses e where e.id = old.expense_id) then
        raise exception 'The deduction is on a final owner statement or kept by a lock, so it stays. Change it on the owner''s statement.'
          using errcode = 'P0001';
      end if;
    end if;
    return old;
  end if;

  if new.amount_sen is null or new.amount_sen <= 0 or new.placement is null or new.placement not in ('o2', 'deduction') then
    raise exception 'A charge is an amount above RM 0.00, as an O2 charge or as a deduction.' using errcode = 'P0001';
  end if;
  -- One line's charges are added one at a time.
  perform pg_advisory_xact_lock(440, hashtext(new.line_id::text));
  select l.account_code, l.debit_sen, l.notes, j.entry_date::date as entry_date, j.source_type, j.source_doc_no, j.posted,
         coalesce(j.reversed, false) as reversed, j.company_id
    into ln
    from scm.journal_entry_lines l join scm.journal_entries j on j.id = l.journal_entry_id
   where l.id = new.line_id;
  if not found then
    raise exception 'That ledger line is not there.' using errcode = 'P0001';
  end if;
  if not ln.posted or ln.reversed or ln.account_code is distinct from '650-0120' or coalesce(ln.debit_sen, 0) <= 0
     or ln.source_type not in ('PV', 'API', 'ACJ') or ln.entry_date < date '2026-11-01' then
    raise exception 'Only a payment on 650-0120 from November 2026 that still stands in the ledger is charged to an owner here.'
      using errcode = 'P0001';
  end if;
  if ln.source_type = 'PV' and exists (
       select 1 from scm.payment_vouchers pv
        where pv.company_id = ln.company_id and pv.pv_number = ln.source_doc_no
          and (pv.staff_receipt_id is not null or pv.petty_cash_float_id is not null
               or exists (select 1 from scm.payment_voucher_lines pl where pl.pv_id = pv.id and pl.staff_receipt_id is not null))) then
    raise exception 'This voucher pays a staff claim: the owner pays a claim back on the claim (Petty cash), not here.'
      using errcode = 'P0001';
  end if;
  if exists (
       select 1 from scm.payment_request_recoveries r
        where r.unit_id = new.unit_id
          and r.request_id in (
            select pv.payment_request_id from scm.payment_vouchers pv
             where ln.source_type = 'PV' and pv.company_id = ln.company_id and pv.pv_number = ln.source_doc_no
            union all
            select pl.payment_request_id from scm.payment_voucher_lines pl join scm.payment_vouchers pv on pv.id = pl.pv_id
             where ln.source_type = 'PV' and pv.company_id = ln.company_id and pv.pv_number = ln.source_doc_no
            union all
            select i.payment_request_id from scm.ap_invoices i
             where ln.source_type = 'API' and i.company_id = ln.company_id and i.invoice_number = ln.source_doc_no)) then
    raise exception 'This unit''s owner already pays this back through the payment request, so the owner is not charged twice.'
      using errcode = 'P0001';
  end if;
  select u.owner_id into v_owner from pos.units u where u.id = new.unit_id;
  if v_owner is null then
    raise exception 'This unit has no owner in Property OS, so there is no one to charge.' using errcode = 'P0001';
  end if;

  -- What was paid for, as the ledger line says it. A voucher's line ends with " — <its number>" (rules.ts pvLines): the
  -- number is said once, at the end.
  v_what := nullif(btrim(coalesce(ln.notes, '')), '');
  if v_what is not null and right(v_what, length(' — ' || ln.source_doc_no)) = ' — ' || ln.source_doc_no then
    v_what := nullif(btrim(left(v_what, length(v_what) - length(' — ' || ln.source_doc_no))), '');
  end if;
  v_what := coalesce(v_what, 'payment');
  v_by := (select u.id from pos.users u where u.id = new.set_by);
  v_id := gen_random_uuid()::text;

  if new.placement = 'o2' then
    v_day := pos.owner_charge_day(new.unit_id, v_owner, 'o2', ln.entry_date);
    insert into pos.owner_adjustments (id, owner_id, unit_id, kind, amount, description, occurred_on, reference, state, source,
                                       created_by, created_at, updated_at)
    values (v_id, v_owner, new.unit_id, 'charge', -new.amount_sen::integer,
            left(format('Paid by the company, recovered from the owner: %s (%s)', v_what, ln.source_doc_no), 300),
            v_day, ln.source_doc_no, 'open', 'manual', v_by, v_stamp, v_stamp);
    new.adjustment_id := v_id;
    new.expense_id := null;
  else
    -- deduct_month is set here: the expenses trigger (0323) finds no lock where pos is not on the search path.
    v_day := pos.owner_charge_day(new.unit_id, v_owner, 'additional', ln.entry_date);
    insert into pos.expenses (id, unit_id, category, description, amount, currency, incurred_on, reference, charge_to,
                              created_by, created_at, deduct_month, rolled)
    values (v_id, new.unit_id, 'maintenance', 'Additional Deduction', new.amount_sen::integer,
            'MYR', to_char(ln.entry_date, 'YYYY-MM-DD'), ln.source_doc_no, 'owner', v_by, v_stamp, substr(v_day, 1, 7),
            substr(v_day, 1, 7) <> to_char(ln.entry_date, 'YYYY-MM'));
    new.expense_id := v_id;
    new.adjustment_id := null;
  end if;
  new.lands_in := substr(v_day, 1, 7);
  return new;
end $$;
revoke all on function scm.ledger_owner_charge_trigger() from public;

notify pgrst, 'reload schema';
