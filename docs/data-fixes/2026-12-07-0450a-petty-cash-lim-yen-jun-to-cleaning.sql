-- APPLIED to production on 7 Dec 2026 (10:47 Malaysian time) as migration 0450a (migrate-production.yml, --only=0450a,
-- the dry run first), after #1574 was merged. Kept here, not in migrations-pg: a one-off change of production rows;
-- public.pos_migrations keeps its row. That run then stopped at 0451 ("edited after it ran"), not part of this fix.
-- It moved exactly the 19 receipts the table below lists, RM 5,021.64, to the Cleaning float and put their 19 lines on
-- Cleaning. Checked after (read only): all 19 are on the Cleaning float, still waiting for a check, each line on
-- Cleaning; no receipt of LIM YEN JUN's is left on the Management float, which holds only FONG's own; the Cleaning
-- float's balance is -1,521.64 and the Management float's 1,000.00.
-- The receipt and line ids it changed, for the REVERSAL (receipt number, receipt id, line id):
--   CLM-2611-100 96debd6a-e908-4bee-bb98-6b68a6d06abe a311130d-37ad-4b62-a81c-670113263491
--   CLM-2611-101 4382f98f-aa8a-4523-9da2-0604675c8101 d7327df0-3d79-4a3d-824c-8a5878c64425
--   CLM-2611-102 df89b390-25a9-4503-9566-d8b49875d446 a477be59-f8c2-4c9f-a4b5-b1c5078cedfb
--   CLM-2611-103 8c47d86d-36c4-4d3b-b63e-0e4423cdf92d 3ce01366-d815-4f32-8852-5669898b8ed1
--   CLM-2611-104 13f10f92-a8d4-4a90-8bc1-9a1d37a5497c 779dac76-6195-4f94-ac50-f886df56e3c0
--   CLM-2612-009 528dd1ec-975b-409a-8fcd-f1e0f0e2ea54 94f2ac9e-9636-4475-9146-5f7d5363fc69
--   CLM-2612-010 983a7fac-4a37-4d48-81a5-ad492cf7fb8c d66f9d69-ce60-411c-a975-664c0317cbea
--   CLM-2612-011 913e6e27-49af-4559-8e0b-b122295b9f0c 0a1951de-004b-43cc-88fc-46aa5de62d4c
--   CLM-2612-012 c04ffcff-b645-4304-ae7f-ebba4e7cb212 72a39bef-3783-417b-b276-0c6326d762a8
--   CLM-2612-013 22dec182-8ecf-4ea4-8902-6a6893b2a518 6fbf0b09-28d3-475b-970e-e15ddddbc975
--   CLM-2612-014 9f42fb68-d03f-434e-bee1-b9f7731713de 88dda358-7175-4e20-9d61-401b52071650
--   CLM-2612-015 45e3249f-901d-46f5-8a35-f91b7b6ddeb9 a52ae8b4-4e6b-4b7e-8d34-fe6f070d16b3
--   CLM-2612-016 940f2c44-06a4-4400-8696-f3ffde3946af 6e34b370-5c07-4d45-bf36-57d28b1f1687
--   CLM-2612-017 10b7f684-6c77-445a-a35d-da658462c3e7 636ee41f-f76f-441a-bce1-a38bde0dba12
--   CLM-2612-018 6246b03d-cff1-47cd-9274-8bb9c766a3ab dd56313c-fc99-4c00-989e-90ab770f1579
--   CLM-2612-019 fa4a3b3a-f46c-4225-bf00-3d9d867d3a19 a037693b-a6ba-4c40-8ed1-e5df32e0d1e4
--   CLM-2612-020 2d850f5d-f1f8-4382-8fcd-d864778ee7ed c6119773-1616-4b66-a611-ca5c8191514c
--   CLM-2612-021 0e50d0c3-c477-4789-b8cd-d4bd84d1c516 b598b654-63dc-4154-a1c0-96eeec88e604
--   CLM-2612-022 761b9212-a738-4cb7-ae49-933b9d702c41 a55e6a64-b310-464a-a93f-c0f9882cdaa0
--
-- 0450a_petty_cash_lim_yen_jun_to_cleaning: LIM YEN JUN's receipts waiting for a check move from the Management petty
-- cash (kept by FONG, booked to 315-0070) to the Cleaning one (kept by YJ, booked to 315-0040). chew, 7 Dec 2026, on the
-- Management float's page: "这个submission 为什么在这里？", "LIm Yen JUn 的就yj的", "对，进 Cleaning"; asked whether to
-- add a way to move receipts between floats: "不需要，暂时直接把LIm yen jun 的放过去 cleaning 他的petty cash".
--
-- Numbered 0450a so that it sorts before 0451: scripts/migrate-pg.mjs stops at 0451, which was edited after it ran on
-- 4 Dec 2026, so no file after it can be applied until that is put right. Nothing here depends on 0451.
--
-- Why: the staff list has LIM YEN JUN in Management (a Director). Since the Management float was opened on 2 Dec 2026,
-- everyone in Management hands receipts in to it unless finance points them at another float (Petty cash › People on
-- another float), so his went to FONG's. He is YJ, who keeps the Cleaning petty cash, and they are its spending. The
-- app has no way to move a receipt to another float.
--
-- What it changes, as production is when it runs: LIM YEN JUN's receipts on the Management float, every one still
-- waiting for a check (nothing booked: no journal, voucher or petty cash entry). Each moves to the Cleaning float, so
-- checking it books it against 315-0040 and the Cleaning float's balance counts it. A line still on Company, the
-- sub-department it started on from the Management float (SOP 1.1: a line starts on its float's department's), starts
-- on Cleaning instead, as if he had handed it in there. Nothing else changes: amounts, dates, photos, status, and the
-- accounts (none chosen yet). His later receipts still go to the Management float unless finance adds him under
-- People on another float.
--
-- On production on 7 Dec 2026 (read only), 19 receipts, RM 5,021.64, each one line on Company with no account:
--   CLM-2611-100  29 Nov  ot meal                          225.62
--   CLM-2611-101  29 Nov  ot meal                          102.76
--   CLM-2611-102  15 Nov  -                                 26.10
--   CLM-2611-103   7 Nov  Tenaga Nasional Berhad, utility  176.57
--   CLM-2611-104   3 Nov  PETRONAS East West Link           65.00
--   CLM-2612-009   6 Dec  BOLT SERVICES MY SDN. BHD.       160.00
--   CLM-2612-010   6 Dec  BOLT SERVICES MY SDN. BHD.       133.00
--   CLM-2612-011   6 Dec  ehailing                          65.30
--   CLM-2612-012   6 Dec  Grab                             129.23
--   CLM-2612-013   6 Dec  Grab                             132.30
--   CLM-2612-014   6 Dec  Grab                              39.00
--   CLM-2612-015   6 Dec  ot meal                          347.51
--   CLM-2612-016   6 Dec  -                               327.15
--   CLM-2612-017   6 Dec  -                               853.98
--   CLM-2612-018   6 Dec  -                               300.00
--   CLM-2612-019   6 Dec  PETRONAS                         260.00
--   CLM-2612-020   6 Dec  Setel                            525.00
--   CLM-2612-021   6 Dec  Setel                            543.12
--   CLM-2612-022   3 Dec  Touch 'n Go                      610.00
-- The Management float's balance goes from -4,021.64 to 1,000.00, its float. The Cleaning float's goes from 3,500.00 to
-- -1,521.64: below zero is the keeper's own money, until a top-up of RM 5,021.64 brings it back to its float.
--
-- It stops, changing nothing, if finance has acted on one of his receipts on the Management float (checked, rejected,
-- booked or paid: its journal would need moving too), or the Cleaning float or sub-department is not there or closed.
-- An empty database, or one where they have moved already, is left alone; run again after it is done, it does nothing.
-- The notices list each receipt it moves and each line it puts on Cleaning.
--
-- REVERSAL (the receipt and line ids from the apply notices):
--   update scm.staff_receipt_lines set sub_department_id = 'b1c0ace2-8532-4720-b57e-0623c6250c90', department = 'shared'
--   where id in (<line ids>);
--   update scm.staff_receipts set float_id = '002d6bd6-cead-4fa5-ad23-cfc1ec5533b8'
--   where id in (<receipt ids>) and status = 'HANDED_IN';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450a, dry run first.
set local lock_timeout = '5s';

do $$
declare
  person constant text := 'cbdd7517-4b90-4734-98f3-180e61da8ec0';        -- LIM YEN JUN
  mgmt constant uuid := '002d6bd6-cead-4fa5-ad23-cfc1ec5533b8';          -- Management, kept by FONG, 315-0070
  cln constant uuid := 'a61b4e30-02e2-4762-90d8-a8a633809f95';           -- Cleaning, kept by YJ, 315-0040
  company_sub constant uuid := 'b1c0ace2-8532-4720-b57e-0623c6250c90';   -- Company (shared)
  cleaning_sub constant uuid := 'cb2a86ab-ca3d-4ee3-bd07-e8f5b8a0934f';  -- Cleaning (rental)
  n int;
  n_done int;
  n_lines int;
  sen bigint;
  bad text;
  r record;
begin
  perform 1 from scm.staff_receipts where submitter_user_id = person and float_id = mgmt for update;
  select count(*), coalesce(sum(amount_sen), 0) into n, sen
  from scm.staff_receipts where submitter_user_id = person and float_id = mgmt;
  if n = 0 then
    raise notice '0450a: no receipt of LIM YEN JUN''s on the Management float (an empty database, or already moved)';
    return;
  end if;

  if not exists (select 1 from scm.petty_cash_floats f join scm.petty_cash_floats m on m.id = mgmt
                 where f.id = cln and f.active and f.company_id = m.company_id) then
    raise exception '0450a: the Cleaning float is not there, is closed, or is in another company';
  end if;
  if not exists (select 1 from scm.acc_sub_departments where id = cleaning_sub and active and department = 'rental') then
    raise exception '0450a: the Cleaning sub-department is not there or is retired';
  end if;

  -- Every one still waiting for a check, with nothing booked or paid on it.
  select string_agg(x.receipt_no || ' (' || x.status || ')', ', ' order by x.receipt_no) into bad
  from scm.staff_receipts x
  where x.submitter_user_id = person and x.float_id = mgmt
    and (x.status <> 'HANDED_IN' or x.checked_at is not null or x.je_id is not null or x.writeoff_je_id is not null
      or x.topup_pv_id is not null or x.payback_pv_id is not null
      or exists (select 1 from scm.petty_cash_events e where e.receipt_id = x.id));
  if bad is not null then
    raise exception '0450a: finance has acted on % on the Management float; look at it first', bad;
  end if;

  for r in
    select x.id, x.receipt_no, x.spend_date, x.amount_sen, x.vendor_name,
      (select string_agg(l.id::text, ', ' order by l.sort, l.id) from scm.staff_receipt_lines l
       where l.receipt_id = x.id and l.sub_department_id = company_sub) as lines
    from scm.staff_receipts x
    where x.submitter_user_id = person and x.float_id = mgmt
    order by x.spend_date, x.receipt_no
  loop
    raise notice '0450a: % (%) % %, RM %: to the Cleaning float; lines from Company to Cleaning: %', r.receipt_no, r.id,
      r.spend_date, coalesce(r.vendor_name, '-'), to_char(r.amount_sen / 100.0, 'FM999,990.00'), coalesce(r.lines, 'none');
  end loop;

  update scm.staff_receipt_lines l set sub_department_id = cleaning_sub, department = 'rental'
  from scm.staff_receipts x
  where l.receipt_id = x.id and x.submitter_user_id = person and x.float_id = mgmt and l.sub_department_id = company_sub;
  get diagnostics n_lines = row_count;

  update scm.staff_receipts set float_id = cln, updated_at = now()
  where submitter_user_id = person and float_id = mgmt and status = 'HANDED_IN';
  get diagnostics n_done = row_count;
  if n_done <> n then
    raise exception '0450a: expected to move % receipts, moved %', n, n_done;
  end if;

  raise notice '0450a: moved % receipts, RM %, to the Cleaning float; % lines now on Cleaning', n,
    to_char(sen / 100.0, 'FM999,990.00'), n_lines;
end
$$;
