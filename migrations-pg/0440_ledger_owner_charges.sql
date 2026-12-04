-- 0440_ledger_owner_charges: Charge owner on what finance paid itself, from Maintenance spend (chew, 4 Dec 2026: "Spent
-- List 那边可能需要分类：1. 他们从maintaince task list 上面submit上来的 2. 我这边直接做付款的", and "那边他们会计算要 charge
-- 多少，或者说直接fully cover by owner").
--
-- The second kind is what finance paid on 650-0120 (upkeep and maintenance of the homestay premises, claimable): a line
-- of a payment voucher (PV), of an AP invoice (API), or of an AutoCount document brought in as a journal (ACJ), dated
-- from November 2026. Until October, what owners paid back was settled in AutoCount and the owner workbook. A voucher
-- that pays a staff claim is the first kind's, and is left out.
--
-- Finance chooses, line by line, which units' owners pay how much. A line paid for several units is split between them.
-- Each charge says where it goes on the owner's statement (chew, 4 Dec 2026: "每笔让财务自己选"):
--   'o2'         an O2 charge: the owner's alone, after the split (pos.owner_adjustments), as a payment request's or a
--                staff claim's "the owner pays this back" (0352, 0363) and the September and October maintenance fees.
--   'deduction'  an additional deduction: before the split, shared (pos.expenses, category maintenance, charged to the
--                owner), as a maintenance job's charge.
-- Nothing is charged by itself: only what finance saves.
--
--   scm.ledger_owner_charges           one row per ledger line and unit: the amount, where it goes, the month it lands
--                                      in, and the O2 charge or the deduction it made. A posted voucher whose lines are
--                                      changed has its journal lines rebuilt in place, the same entry (payment-
--                                      vouchers.ts, 2 Dec 2026): its charges move to the rebuilt lines in the same
--                                      transaction (conts/owner-charges-carry.ts), which is why the line is checked at
--                                      commit. Anything else changed after posting is reversed and posted again: its
--                                      charges stay on the reversed line, listed until finance removes them.
--   pos.owner_charge_day(unit, owner, stage, day)
--                                      the day a charge lands on: the payment's own day, or else the first day of the
--                                      first later month that is neither locked for that stage on the unit nor final
--                                      for the owner. 0363's rule, from the payment's month instead of today.
--   scm.ledger_owner_charge_trigger()  before a charge is added: the line is a posted debit on 650-0120 of a PV, API or
--                                      ACJ from November 2026, not reversed, and not a staff claim's voucher. Its owners
--                                      are charged no more than the line. A unit whose owner already pays the line's
--                                      payment request back (0352) is refused, so no owner pays twice. The unit must
--                                      have an owner. Then the O2 charge or the deduction is written.
--                                      Before a charge is removed, what it made is taken back:
--                                        - the O2 charge while it is open, on no closed statement and kept by no O2
--                                          lock (0363's rule);
--                                        - the deduction while no lock keeps it and its month is not final for the
--                                          owner (lockGuards.ts keptCostProblem, expenses.ts isPeriodLocked).
--                                      Otherwise the removal is refused: it is changed on the owner's statement.
--                                      Security definer, owned by the migration's role: the engine cannot write pos,
--                                      and Property OS cannot read scm.
--   scm.set_ledger_owner_charges(line, charges, by)
--                                      a line's charges replaced in one go. One that is unchanged stays. A change that
--                                      is refused leaves the line as it was.
--
-- REVERSAL: drop function scm.set_ledger_owner_charges(uuid, jsonb, text);
--   drop trigger ledger_owner_charges_post on scm.ledger_owner_charges; drop function scm.ledger_owner_charge_trigger();
--   drop function pos.owner_charge_day(text, text, text, date); drop table scm.ledger_owner_charges;
--   (the O2 charges and deductions already made stay; delete them by hand if needed)
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0440, dry run first.

set local lock_timeout = '5s';

create table scm.ledger_owner_charges (
  line_id uuid not null references scm.journal_entry_lines(id) deferrable initially deferred,
  unit_id text not null,
  amount_sen bigint not null check (amount_sen > 0),
  placement text not null check (placement in ('o2', 'deduction')),
  set_by text,
  set_at timestamptz not null default now(),
  -- The statement month it went on (YYYY-MM), and what it made there.
  lands_in text,
  adjustment_id text,
  expense_id text,
  primary key (line_id, unit_id)
);
alter table scm.ledger_owner_charges owner to scm_engine;
alter table scm.ledger_owner_charges enable row level security;
revoke all on scm.ledger_owner_charges from anon, authenticated;
-- Added and removed, never edited: a change is a removal (taken back) and a new charge. Only the engine, as the
-- table's owner, moves a charge to its voucher's rebuilt line.
grant select, insert, delete on scm.ledger_owner_charges to service_role, pos_app;

create or replace function pos.owner_charge_day(p_unit text, p_owner text, p_stage text, p_day date)
returns text language plpgsql stable security definer set search_path = ''
as $$
declare
  v_month text := to_char(p_day, 'YYYY-MM');
  v_day text := to_char(p_day, 'YYYY-MM-DD');
begin
  while exists (select 1 from pos.owner_report_locks k where k.unit_id = p_unit and k.stage = p_stage and k.month = v_month)
     or exists (select 1 from pos.owner_statements s where s.owner_id = p_owner and s.state in ('finalised', 'sent', 'paid')
                  and substr(s.period_start::text, 1, 7) = v_month) loop
    v_month := to_char((v_month || '-01')::date + interval '1 month', 'YYYY-MM');
    v_day := v_month || '-01';
  end loop;
  return v_day;
end $$;
revoke all on function pos.owner_charge_day(text, text, text, date) from public;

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
  -- One line's charges are added one at a time (the total below counts the others).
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
  if (select coalesce(sum(c.amount_sen), 0) from scm.ledger_owner_charges c where c.line_id = new.line_id and c.unit_id <> new.unit_id)
       + new.amount_sen > ln.debit_sen then
    raise exception 'The owners are charged no more than the line, RM %.', to_char(ln.debit_sen / 100.0, 'FM999,999,990.00')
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
    values (v_id, new.unit_id, 'maintenance', left(format('%s (%s)', v_what, ln.source_doc_no), 300), new.amount_sen::integer,
            'MYR', to_char(ln.entry_date, 'YYYY-MM-DD'), ln.source_doc_no, 'owner', v_by, v_stamp, substr(v_day, 1, 7),
            substr(v_day, 1, 7) <> to_char(ln.entry_date, 'YYYY-MM'));
    new.expense_id := v_id;
    new.adjustment_id := null;
  end if;
  new.lands_in := substr(v_day, 1, 7);
  return new;
end $$;
revoke all on function scm.ledger_owner_charge_trigger() from public;

create trigger ledger_owner_charges_post before insert or delete on scm.ledger_owner_charges
  for each row execute function scm.ledger_owner_charge_trigger();

create or replace function scm.set_ledger_owner_charges(p_line uuid, p_charges jsonb, p_by text)
returns setof scm.ledger_owner_charges language plpgsql security invoker set search_path = ''
as $$
begin
  if jsonb_typeof(coalesce(p_charges, '[]'::jsonb)) <> 'array' then
    raise exception 'The charges must be a list.' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(440, hashtext(p_line::text));
  delete from scm.ledger_owner_charges c
   where c.line_id = p_line
     and not exists (select 1 from jsonb_to_recordset(coalesce(p_charges, '[]'::jsonb)) as x(unit_id text, amount_sen bigint, placement text)
                      where x.unit_id = c.unit_id and x.amount_sen = c.amount_sen and x.placement = c.placement);
  insert into scm.ledger_owner_charges (line_id, unit_id, amount_sen, placement, set_by)
  select p_line, x.unit_id, x.amount_sen, x.placement, p_by
    from jsonb_to_recordset(coalesce(p_charges, '[]'::jsonb)) as x(unit_id text, amount_sen bigint, placement text)
   where not exists (select 1 from scm.ledger_owner_charges c where c.line_id = p_line and c.unit_id = x.unit_id);
  return query select c.* from scm.ledger_owner_charges c where c.line_id = p_line order by c.unit_id;
end $$;
revoke all on function scm.set_ledger_owner_charges(uuid, jsonb, text) from public;
grant execute on function scm.set_ledger_owner_charges(uuid, jsonb, text) to service_role, pos_app;

notify pgrst, 'reload schema';
