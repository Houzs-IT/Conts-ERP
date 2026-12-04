-- APPLIED to production on 1 Dec 2026 as migration 0414 (migrate-production.yml, --only=0414). Kept here, not in
-- migrations-pg: a one-off fix of five production reservations and their October reconciliation decisions;
-- public.pos_migrations keeps its row. After it, each line was kept as it is on the October Airbnb reconciliation with
-- the note that the company bears the refund, and the five units' October income was locked. Checked after: D-18-03
-- 6,076.85, C-15-13A 4,755.59, D-38-07 4,783.14 (as the workbook), C-20-08 4,185.78 (workbook 4,185.79), A-29-02
-- 3,796.02 (workbook 3,795.99): the sen are rounding of the nights split.

-- 0414_oct_income_airbnb_refunds_company: one-off data fix of October income, chew 1 Dec 2026 ("全部公司承担吧，10月以前
-- 我不怎么限制，11月他们做airbnb reconciliation时确定对就可以了").
-- Airbnb took money back from five October stays for its guests (resolution adjustments). The owner workbook paid
-- October on 9 Nov 2026 without those refunds: the company bears them. On the October Airbnb reconciliation the
-- reservations took Airbnb's lower figure instead (set by YUAN MIN on 17 Nov, or already HostPlatform's when ZOE
-- confirmed on 13 Nov), so each owner shared the refund. Each reservation now holds the workbook's figure, the
-- Airbnb fee staying and the guest total moving:
--   HM82TNXBMM  D-18-03   25-29 Oct  net 493.04 -> 719.16  refund 226.12 (bathroom smell and clog, YUAN MIN's note)
--   HMNTYQ4MQ3  A-29-02   20-22 Oct  net 106.85 -> 271.43  refunds 84.61 + 79.98 (cleanliness, YUAN MIN's note)
--   HMQKZN9XN9  C-15-13A  3-4 Oct    net 148.55 -> 289.75  refunds 61.21 + 79.98 (no note; stay cut from a month)
--   HM4RXFKY4Q  C-20-08   8-10 Oct   net 284.49 -> 392.15  refund 107.67 (stay cut short with Airbnb, YUAN MIN's note)
--   HMMS9RT4F8  D-38-07   6-11 Oct   net 988.20 -> 1,088.20 refund 100.00 (no note)
-- Each stay is wholly in October, so each unit's October income becomes the workbook's. October carries nothing late
-- (settings report.lateFrom) and none of these units has its October income locked yet. Their October reconciliation
-- decisions (three set the lower figure, two confirmed it) go, so each line is decided again: kept as it is, through
-- the reconciliation page, with the reason. They wrote nothing else (no company income, no owner adjustment).
-- Every row is checked first as it was on 1 Dec 2026 (each reservation's unit, dates, state, gross and fee; each
-- decision's action and what it wrote; no October income lock on these units), and one that changed stops it all.
-- On an empty database nothing changes.
-- REVERSAL: the reservations: update pos.reservations set gross_booking_value = <from_gross> where id = <id> (below);
-- the decisions: confirm the five lines again on the October Airbnb reconciliation.
set local search_path = pos;
set local lock_timeout = '5s';

create temp table res_0414 (id text, ref text, unit_code text, check_in text, check_out text, from_gross integer, fee integer,
                            to_gross integer, decision_id text, action text) on commit drop;
insert into res_0414 values
  ('hp-res-M8ZR96MNX', 'HM82TNXBMM', 'D-18-03', '2026-10-25', '2026-10-29', 62692, 13388, 85304, 'ard-9403b10b-016c-498f-8a92-687ff5aff103', 'set_amount'),
  ('hp-res-UF5K2R01P', 'HMNTYQ4MQ3', 'A-29-02', '2026-10-20', '2026-10-22', 27224, 16539, 43682, 'ard-7a7a78c9-6064-4db7-9db1-2ef1e8eea077', 'set_amount'),
  ('hp-res-Z2OMVF48J', 'HMQKZN9XN9', 'C-15-13A', '2026-10-03', '2026-10-04', 20249, 5394, 34369, 'ard-a20d847e-3c85-4198-b646-c154b5f585d0', 'none'),
  ('hp-res-74AWULTKL', 'HM4RXFKY4Q', 'C-20-08', '2026-10-08', '2026-10-10', 115948, 87499, 126714, 'ard-f69b86e2-9be5-48de-8934-49c8a10d45fa', 'set_amount'),
  ('hp-res-G7V88ZA10', 'HMMS9RT4F8', 'D-38-07', '2026-10-06', '2026-10-11', 119079, 20259, 129079, 'ard-042e3e19-29f4-428f-8591-a7f4e14594c0', 'none');

do $$
declare
  found_n integer;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select count(*) into found_n from res_0414 f join reservations r on r.id = f.id;
  if found_n = 0 then
    raise notice '0414: none of these reservations is here (an empty database): nothing to do';
    return;
  end if;
  select string_agg(f.ref, ', ') into bad
    from res_0414 f left join reservations r on r.id = f.id left join units u on u.id = r.unit_id
   where r.id is null or r.external_ref is distinct from f.ref or r.channel <> 'airbnb' or r.state <> 'checked_out'
      or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from f.unit_code
      or left(r.check_in::text, 10) <> f.check_in or left(r.check_out::text, 10) <> f.check_out
      or r.gross_booking_value <> f.from_gross or r.channel_fee <> f.fee;
  if bad is not null then raise exception '0414: reservation not as checked on 1 Dec 2026: %', bad; end if;
  select string_agg(f.ref, ', ') into bad
    from res_0414 f left join airbnb_recon_decisions d on d.id = f.decision_id
   where d.id is null or d.month <> '2026-10' or d.code <> f.ref or d.action <> f.action
      or coalesce(d.applied::jsonb -> 'incomeIds', '[]'::jsonb) <> '[]'::jsonb or coalesce(d.applied::jsonb -> 'shares', '[]'::jsonb) <> '[]'::jsonb
      or exists (select 1 from airbnb_company_income i where i.decision_id = f.decision_id);
  if bad is not null then raise exception '0414: decision not as checked on 1 Dec 2026: %', bad; end if;
  select string_agg(f.unit_code, ', ') into bad
    from res_0414 f join reservations r on r.id = f.id
    join owner_report_locks l on l.unit_id = r.unit_id and l.month = '2026-10' and l.stage = 'income';
  if bad is not null then raise exception '0414: October income is locked for %', bad; end if;

  update reservations r set gross_booking_value = f.to_gross, updated_at = stamp from res_0414 f where r.id = f.id;
  delete from airbnb_recon_decisions d using res_0414 f where d.id = f.decision_id;

  select string_agg(f.ref, ', ') into bad from res_0414 f join reservations r on r.id = f.id
   where r.gross_booking_value <> f.to_gross or r.channel_fee <> f.fee;
  if bad is not null then raise exception '0414: not set as meant: %', bad; end if;
  if exists (select 1 from airbnb_recon_decisions d join res_0414 f on d.month = '2026-10' and d.code = f.ref) then
    raise exception '0414: an October decision is still there';
  end if;
end $$;
