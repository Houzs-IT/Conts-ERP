-- APPLIED to production on 19 Dec 2026 (14:15 Malaysian time) as migration 0505_reno_cost_before_september
-- (migrate-production.yml, --only=0505_reno_cost_before_september, the dry run first, which had it as the only one
-- pending), after #1829 was merged. Kept here, not in migrations-pg: a one-off change of production rows;
-- public.pos_migrations keeps its row. The run ended green ("Applied 1."): "0505: cost before 1 Sep 2026 filled in on
-- 14 contracts: RM 227,146.89 on 10, nil on 4". The engine was deployed again after it (deploy-engine-production.yml,
-- part=both, green).
-- Confirmed before it ran: chew, 19 Dec 2026, "要" to 13 of them, then "合并" to the list of 14 with AVA A21-11 in it.
-- Checked after (read only): each of the 14 has its figure; 74 contracts signed before 1 Sep 2026 have one in all and
-- none is left without it; the run wrote no other contract. On the live pages: Renovation projects shows 17 over budget
-- (15 before) and RM 184,016.22 more earned by completion, SUNWAY ALISHAN A27-03 at 71,604.53 spent and 99%, AVA KIARA
-- BAY A21-11 at 250.00 spent and 0.5%; Performance P&L, Renovation (by completion), reads 1,846,578.53 for November 2026
-- and 391,083.07 for December to the 19th.
-- REVERSAL: update scm.reno_so_contracts set golive_cost_sen = null, updated_at = now() where company_id = 1 and
--   so_doc_no in (<the 14 below>). A one-off change of production rows: once applied it moves to docs/data-fixes.
-- 0505_reno_cost_before_september: what AutoCount spent before 1 Sep 2026 on the 14 old renovation contracts that still
-- have no such figure. chew, 19 Dec 2026: "要", asked whether to fill in the cost before September of 13 of them. The 14th,
-- AVA A21-11, turned up while doing it and is put to chew with the pull request.
--
-- Why: a contract's completion is the cost spent on it over its expected cost (acc/reno-completion.ts). Cost booked from
-- 1 Sep 2026 is in the books; what AutoCount spent before that is golive_cost_sen (0188). 60 contracts got theirs on
-- 18 Nov 2026. Thirteen of these were being checked then and came in on 23 Nov without it. AVA A21-11 was entered as
-- D21-11 then, a unit AutoCount does not have, and has been put right since. All 14 read "Cost before go-live not
-- entered" on the Renovation projects page, with a completion that leaves out everything done before September.
--
-- The figures: the Cost column of AutoCount's Project P&L to 31/08/2026 (project P&L.xlsx, exported 18 Nov 2026; "是到
-- 31/08 的", chew the same day), the source of the 60. No cost in the books on these projects is dated before 1 Sep.
--   TC-SO-2505-001  THE HENGE E18-01         E-1801(R)                           30,713.15
--   TC-SO-2508-002  DIVO B16-05              B-1605(R)                           21,112.90
--   TC-SO-2511-001  AVA KIARA BAY B31-09     B-3109(R)                           21,355.40
--   TC-SO-2512-003  AVA KIARA BAY A21-11     A-2111(R)                              250.00
--   TC-SO-2602-001  THE ERA C-21-03A         C-2103A(R)                          12,287.83
--   TC-SO-2602-002  SKYLINE KL A-47-10       A-4710(R)                           18,821.58
--   TC-SO-2603-004  KENSHO 21-01             21-01 (R)                           18,194.80
--   TC-SO-2603-012  TRINITY A2-15-03A        A21503A(R)                               0.00
--   TC-SO-2604-003  D'TERRA B-35-16          B-3516(R)                           23,417.45
--   TC-SO-2604-004  PRESTIGE B26-03          B-2603(R)                           12,508.45
--   TC-SO-2604-009  EMERALD 9 D-38-09        D-3809(R)                                0.00
--   TC-SO-2606-003  SUNWAY ALISHAN A27-03    27-03 (R), A-2703(R), 27-03(R)      68,485.33  (40,349.83 + 27,926.60 + 208.90,
--                                            one unit under three codes: "对，三个加起来", chew, 18 Nov 2026)
--   TC-SO-2608-003  LEGACY OUG A26-03        A2603(R)                                 0.00
--   TC-SO-2608-005  ASTER HILL B16-15        B-1615(R)                                0.00
--   Ten with a cost, RM 227,146.89; nil is entered as nil: AutoCount booked nothing on those four before September.
--   AVA A21-11 is A-2111(R): the same building and unit, the same customer (301-M027), and AutoCount's income on it,
--   RM 2,000.00, is the contract less what is not yet invoiced here (73,340.45 less 71,340.45). After these 14 no old
--   contract is left without the figure.
--
-- What changes: golive_cost_sen of these 14 alone. Nothing posts: the books, the orders, what customers paid or owe and
-- the commission stay as they are. By acc/reno-completion on production's rows of 19 Dec 2026 (read only):
--   completion   THE HENGE 46.72% to 88.40%, AVA B31-09 0% to 66.40%, D'TERRA 17.13% to 80.00%, PRESTIGE 14.85% to 77.39%,
--                SUNWAY ALISHAN 6.87% to 99.00%, AVA A21-11 0% to 0.49%. The four nil ones keep theirs; DIVO, THE ERA,
--                SKYLINE KL and KENSHO are handed over, 100% before and after.
--   over budget  SUNWAY ALISHAN: 71,604.53 spent of 45,376.66 expected, on a contract of 64,823.80. SKYLINE KL: 18,821.58
--                of 18,368.00. Projects over budget on the page: 15 to 17.
--   Performance P&L, Renovation (by completion): November 2026 earns RM 184,297.64 more (1,662,280.89 to 1,846,578.53),
--                December to the 19th RM 281.42 less, September and October the same. The work is older than November, but
--                every old contract's expected cost was first set on 17 or 18 Nov 2026 and counts from that day, so all it
--                had done until then is earned in November, as it already is for the 60.
--
-- On production on 19 Dec 2026 (read only): the 14 are there, signed before 1 Sep 2026, each with no such cost. If any of
-- that is no longer so, the block stops and nothing changes. Run again after it is done, it does nothing.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

do $$
declare
  co constant bigint := 1;
  books_start date;
  n int;
  bad text;
begin
  create temp table k0505 (so_doc_no text primary key, cost_sen bigint not null) on commit drop;
  insert into k0505 values
    ('TC-SO-2505-001', 3071315),
    ('TC-SO-2508-002', 2111290),
    ('TC-SO-2511-001', 2135540),
    ('TC-SO-2512-003', 25000),
    ('TC-SO-2602-001', 1228783),
    ('TC-SO-2602-002', 1882158),
    ('TC-SO-2603-004', 1819480),
    ('TC-SO-2603-012', 0),
    ('TC-SO-2604-003', 2341745),
    ('TC-SO-2604-004', 1250845),
    ('TC-SO-2604-009', 0),
    ('TC-SO-2606-003', 6848533),
    ('TC-SO-2608-003', 0),
    ('TC-SO-2608-005', 0);

  select count(*) into n from k0505 k join reno_so_contracts c on c.so_doc_no = k.so_doc_no and c.company_id = co;
  if n = 0 then
    raise notice '0505: none of the 14 contracts is here (an empty database): nothing to do';
    return;
  end if;
  if n <> 14 then
    select string_agg(k.so_doc_no, ', ' order by k.so_doc_no) into bad from k0505 k
     where not exists (select 1 from reno_so_contracts c where c.so_doc_no = k.so_doc_no and c.company_id = co);
    raise exception '0505: % not found; nothing changed', bad;
  end if;

  perform 1 from reno_so_contracts c join k0505 k on k.so_doc_no = c.so_doc_no where c.company_id = co for update of c;
  if not exists (select 1 from k0505 k join reno_so_contracts c on c.so_doc_no = k.so_doc_no and c.company_id = co
                  where c.golive_cost_sen is distinct from k.cost_sen) then
    raise notice '0505: the 14 contracts have these costs already: nothing to do';
    return;
  end if;

  select s.ledger_start_date into books_start from acc_company_settings s where s.company_id = co;
  if books_start is distinct from date '2026-09-01' then
    raise exception '0505: the books start on %, not 1 Sep 2026, so these figures may overlap them; nothing changed',
      coalesce(books_start::text, 'no day');
  end if;
  select string_agg(c.so_doc_no || case when c.golive_cost_sen is not null
                                        then ' has RM ' || to_char(c.golive_cost_sen / 100.0, 'FM999,990.00') else ' was signed on ' || c.doc_date end,
                    ', ' order by c.so_doc_no) into bad
    from k0505 k join reno_so_contracts c on c.so_doc_no = k.so_doc_no and c.company_id = co
   where c.golive_cost_sen is not null or c.doc_date >= books_start;
  if bad is not null then
    raise exception '0505: % already; look at it first; nothing changed', bad;
  end if;

  update reno_so_contracts c set golive_cost_sen = k.cost_sen, updated_at = now()
    from k0505 k where c.so_doc_no = k.so_doc_no and c.company_id = co;
  get diagnostics n = row_count;
  if n <> 14 or (select sum(cost_sen) from k0505) <> 22714689 then
    raise exception '0505: % contracts would change, RM %, not 14 and RM 227,146.89; nothing changed', n,
      (select to_char(sum(cost_sen) / 100.0, 'FM999,990.00') from k0505);
  end if;
  raise notice '0505: cost before 1 Sep 2026 filled in on 14 contracts: RM 227,146.89 on 10, nil on 4';
end $$;
