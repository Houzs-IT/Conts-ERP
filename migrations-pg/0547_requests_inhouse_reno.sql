-- 0547_requests_inhouse_reno: 21 payment requests of 22 Dec 2026 go from Company to In-house Reno (The Conts). Finance,
-- 28 Dec 2026: "for these payment requests, can help me change the department to Inhouse Renovation"; "one time only,
-- cause the requester wrong selected the department"; to the 21, listed: "Yes, change all 21".
--
-- Why here: finance has no screen that changes the department of a request, only of the voucher or AP invoice made of it.
--
-- What changes, company 1 only: the department and team of the lines of these 21 requests that are on Company. No amount,
-- payee, file, status or document changes, and nothing is posted. The voucher or AP invoice made of one starts on In-house
-- Reno. They stay with finance: the Reno review, which a new In-house Reno request waits for, is not asked for again.
--
-- Left as it is, and named in the log: a request that no longer waits for payment, comes to another amount than on the
-- list, is on a voucher or an AP invoice, or has a line not on Company. On an empty database it does nothing.
-- A one-off change of production rows: once applied it moves to docs/data-fixes.
--
-- REVERSAL, while none is on a voucher or bill: the lines of the requests the log names as moved, back to department
-- 'shared' with the team whose fixed_key is 'company'.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  team uuid;
  before_sen bigint;
  after_sen bigint;
  found_n int;
  moved_n int;
  lines_n int;
  names text;
begin
  create temp table k0547_of (no text primary key, sen bigint not null) on commit drop;
  insert into k0547_of values
    ('PRQ-2612-509', 2540), ('PRQ-2612-510', 3780), ('PRQ-2612-512', 5553), ('PRQ-2612-513', 12864),
    ('PRQ-2612-514', 12119), ('PRQ-2612-515', 5880), ('PRQ-2612-516', 42148), ('PRQ-2612-518', 46266),
    ('PRQ-2612-519', 18980), ('PRQ-2612-520', 1186), ('PRQ-2612-522', 13415), ('PRQ-2612-523', 17218),
    ('PRQ-2612-524', 23585), ('PRQ-2612-525', 10512), ('PRQ-2612-526', 45039), ('PRQ-2612-527', 79798),
    ('PRQ-2612-528', 34806), ('PRQ-2612-529', 166770), ('PRQ-2612-530', 16669), ('PRQ-2612-531', 91827),
    ('PRQ-2612-532', 36121);

  /* Held until this is done, so no voucher or bill is made of one meanwhile. */
  perform 1 from payment_requests r join k0547_of k on k.no = r.request_no where r.company_id = co for update of r;
  create temp table k0547 on commit drop as
  select r.id, r.request_no,
         case when r.status <> 'SUBMITTED' then 'is ' || r.status
              when r.amount_sen <> k.sen then 'comes to another amount'
              when r.ap_invoice_id is not null
                or exists (select 1 from ap_invoices b where b.payment_request_id = r.id and b.status <> 'CANCELLED') then 'has an AP invoice'
              when exists (select 1 from payment_vouchers v where v.payment_request_id = r.id and v.status <> 'CANCELLED')
                or exists (select 1 from payment_voucher_lines l join payment_vouchers v on v.id = l.pv_id
                            where l.payment_request_id = r.id and v.status <> 'CANCELLED') then 'is on a voucher'
              when not exists (select 1 from payment_request_lines l where l.request_id = r.id)
                or exists (select 1 from payment_request_lines l where l.request_id = r.id and (l.department <> 'shared' or l.project_id is not null))
                then 'has a line not on Company'
         end as why
    from payment_requests r join k0547_of k on k.no = r.request_no
   where r.company_id = co;
  select count(*) into found_n from k0547;
  if found_n = 0 then
    raise notice '0547: none of the requests is there (an empty database): nothing to do';
    return;
  end if;

  select id into team from acc_sub_departments where company_id = co and department = 'supply' and fixed_key = 'theconts';
  if team is null then
    raise exception '0547: no In-house Reno team; nothing changed';
  end if;

  select coalesce(sum(l.amount_sen), 0) into before_sen from payment_request_lines l join k0547 q on q.id = l.request_id;
  update payment_request_lines l set department = 'supply', sub_department_id = team
    from k0547 q where q.id = l.request_id and q.why is null;
  get diagnostics lines_n = row_count;
  update payment_requests r set updated_at = now() from k0547 q where q.id = r.id and q.why is null;
  get diagnostics moved_n = row_count;
  select coalesce(sum(l.amount_sen), 0) into after_sen from payment_request_lines l join k0547 q on q.id = l.request_id;
  if after_sen <> before_sen or lines_n < moved_n then
    raise exception '0547: % requests, % lines, % sen before and % after; nothing changed', moved_n, lines_n, before_sen, after_sen;
  end if;

  select string_agg(request_no, ', ' order by request_no) into names from k0547 where why is null;
  raise notice '0547: % of 21 requests moved to In-house Reno (% lines); all found come to % sen: %', moved_n, lines_n, after_sen, coalesce(names, 'none');
  select string_agg(request_no || ' ' || why, ', ' order by request_no) into names from k0547 where why is not null;
  raise notice '0547: left as they are: %; not found: %', coalesce(names, 'none'), 21 - found_n;
end $$;
