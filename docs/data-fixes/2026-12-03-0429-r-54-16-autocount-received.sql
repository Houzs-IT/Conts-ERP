-- APPLIED to production on 3 Dec 2026 as migration 0429 (migrate-production.yml, --only=0429). Kept here, not in
-- migrations-pg: a one-off fix of a production row; public.pos_migrations keeps its row. Checked after:
-- reno_so_contracts.autocount_received_sen of TC-SO-2611-046 is 1,139,940; the SO list view reads RM 18,999.00 paid,
-- balance 0; the order's page shows "RM 18,999.00 - RM 11,399.40 paid before go-live", Balance RM 0.00, PAID. The
-- 17 Nov payment (RM 6,649.65) still waits for finance to confirm its receipt (TC-DraftOR-2611-053).

-- REVERSAL: update scm.reno_so_contracts set autocount_received_sen = null where so_doc_no = 'TC-SO-2611-046';
--
-- 0429_r_54_16_autocount_received: what AutoCount collected on ASTRUM R-54-16 (TC-SO-2611-046, TEO SENG FOOK) before
-- go-live. chew, 3 Dec 2026: "登记".
--
-- The contract was opened on 27 Nov from Jin Ni's quotation QT-2611-039, like the ASTRUM contracts whose AutoCount
-- collection was set on 30 Nov (docs/data-fixes/2026-11-30-reno-autocount-received-astrum.md). This one was missed:
-- AutoCount names the unit R-53A-16 (project R-53A16(R)), not R-54-16. Its order shows RM 7,599.60 paid and
-- RM 11,399.40 to collect, while the customer has paid the whole RM 18,999.00:
--   AutoCount `Ar Collection.xlsx`, both before go-live (16/11/2026):
--     OR-003701  14/07/2026  "ASTRUM R-53A-16 FIRST PAYMENT"    RM 1,899.90
--     OR-004413  23/10/2026  "ASTRUM R-53A-16 SECOND PAYMENT"   RM 9,499.50   (in the ledger as JE-2610-0725)
--   recorded on the order in the ERP, after go-live:
--     17/11/2026  RM 6,649.65  (the bank shows it: Hong Leong 310-0010, "TEO SENG FOOK", bank recon of 25 Nov)
--     02/12/2026  RM   949.95  (TC-HOR-2612-001)
-- None of the ERP payments is in the AutoCount list, so nothing counts twice.
--
-- Sets reno_so_contracts.autocount_received_sen to RM 11,399.40, as POST /accounting/renovation-opening/autocount-received
-- does (acc/reno-autocount-received.ts). It posts nothing: AutoCount's opening balances carry that money.
--
-- Pre-checks, as on 3 Dec 2026: the order is TEO SENG FOOK's confirmed contract for R-54-16 at RM 18,999.00 with no
-- AutoCount figure yet (on the contract or in so_autocount_received) and only the two ERP payments above. One that
-- changed stops it. On an empty database (no such order) nothing changes.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0429, dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  bad text;
begin
  if not exists (select 1 from mfg_sales_orders where doc_no = 'TC-SO-2611-046') then
    raise notice '0429: TC-SO-2611-046 is not here (an empty database): nothing to do';
    return;
  end if;

  select case
      when s.status <> 'RENO_CONFIRMED' then 'status ' || s.status
      when s.debtor_name <> 'TEO SENG FOOK' then 'customer ' || s.debtor_name
      when s.local_total_sen <> 1899900 then 'contract ' || s.local_total_sen
      when c.so_doc_no is null then 'no renovation contract'
      when c.unit_no is distinct from 'R-54-16' then 'unit ' || coalesce(c.unit_no, '(none)')
      when c.autocount_received_sen is not null then 'already set to ' || c.autocount_received_sen
    end into bad
    from mfg_sales_orders s left join reno_so_contracts c on c.so_doc_no = s.doc_no
   where s.doc_no = 'TC-SO-2611-046';
  if bad is not null then raise exception '0429: TC-SO-2611-046 not as checked on 3 Dec 2026: %', bad; end if;
  if exists (select 1 from so_autocount_received where so_doc_no = 'TC-SO-2611-046') then
    raise exception '0429: TC-SO-2611-046 already has an AutoCount figure in so_autocount_received';
  end if;
  if (select count(*) from mfg_sales_order_payments where so_doc_no = 'TC-SO-2611-046') <> 2
     or (select coalesce(sum(amount_sen), 0) from mfg_sales_order_payments where so_doc_no = 'TC-SO-2611-046') <> 759960
     or exists (select 1 from mfg_sales_order_payments where so_doc_no = 'TC-SO-2611-046' and paid_at::date < '2026-11-17') then
    raise exception '0429: TC-SO-2611-046''s payments are not the two of 17 Nov and 2 Dec (RM 7,599.60)';
  end if;

  update reno_so_contracts set autocount_received_sen = 1139940 where so_doc_no = 'TC-SO-2611-046';

  if (select autocount_received_sen from reno_so_contracts where so_doc_no = 'TC-SO-2611-046') is distinct from 1139940 then
    raise exception '0429: the AutoCount figure was not set';
  end if;
end $$;
