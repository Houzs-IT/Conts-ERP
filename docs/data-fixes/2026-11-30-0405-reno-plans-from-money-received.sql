-- APPLIED to production on 30 Nov 2026 as migration 0405 (migrate-production.yml, --only=0405). Kept here, not in
-- migrations-pg: a one-off fix of 19 production orders' plans; public.pos_migrations keeps its row. Checked after: ASTRUM
-- and M ASTRA orders read 10/50/35/5, SKYLINE EMBASSY 15/50/30/5; R-16-22's TC-HOR-2611-026 reads 3RD PAYMENT (35%) & 4TH
-- PAYMENT (5%).

-- 0405_reno_plans_from_money_received: one-off data fix of the payment plans of 20 production sales orders, chew 30 Nov
-- 2026 ("补上"; "你根据收的钱决定不行？"). An official receipt names its instalment from the order's plan (acc/receipt-for).
--   ASTRUM and M ASTRA are paid 10% / 50% / 35% / 5%, as AutoCount's receipts show (ASTRUM R-16-22: 2,049.90, 10,249.50,
--   7,174.65, 1,024.95 of RM 20,499; M ASTRA A-26-05: 4,000, 20,000, 14,000 of RM 40,000) and as chew's tracker says.
--     The renovation contracts opened from Jin Ni's quotations on 27 Nov (TC-SO-2611-043 to -051) carry 15/50/30/5:
--     their 1st becomes 10% and their 3rd 35%. None has an instalment billed yet.
--     The standard orders TC-SO-2611-052, -053, -057, -059, -060, -061 had no plan: 10/50/35/5 is added.
--   SKYLINE EMBASSY is 15% / 50% / 30% / 5% (the tracker, and every SKYLINE EMBASSY contract here): added to the standard
--     orders TC-SO-2611-040, -041, -054, -055.
-- Labels, descriptions and stages as every renovation plan here. On an empty database nothing changes.
-- REVERSAL: update scm.reno_doc_instalments set pct_bp = case seq when 1 then 1500 when 3 then 3000 end
--             where so_doc_no between 'TC-SO-2611-043' and 'TC-SO-2611-051' and seq in (1, 3);
--           delete from scm.reno_doc_instalments where so_doc_no in ('TC-SO-2611-040','TC-SO-2611-041','TC-SO-2611-052',
--             'TC-SO-2611-053','TC-SO-2611-054','TC-SO-2611-055','TC-SO-2611-057','TC-SO-2611-059','TC-SO-2611-060','TC-SO-2611-061');
set local search_path = scm, public;
set local lock_timeout = '5s';

update scm.reno_doc_instalments i
   set pct_bp = case i.seq when 1 then 1000 when 3 then 3500 end
 where i.so_doc_no in ('TC-SO-2611-043','TC-SO-2611-044','TC-SO-2611-045','TC-SO-2611-046','TC-SO-2611-047',
                       'TC-SO-2611-048','TC-SO-2611-049','TC-SO-2611-050','TC-SO-2611-051')
   and i.seq in (1, 3)
   and i.pct_bp = case i.seq when 1 then 1500 when 3 then 3000 end
   and not exists (select 1 from scm.reno_instalment_bills b where b.so_doc_no = i.so_doc_no);

insert into scm.reno_doc_instalments (company_id, so_doc_no, seq, label, pct_bp, description, stage_code, trigger)
select o.company_id, o.doc_no, p.seq, p.label, case when o.building ilike 'SKYLINE%' then p.embassy else p.astrum end,
       p.description, p.stage_code, p.trigger
  from scm.mfg_sales_orders o
 cross join (values
   (1, '1ST PAYMENT', 1000, 1500, 'Deposit upon confirmation.',                 'design',    'so_confirmed'),
   (2, '2ND PAYMENT', 5000, 5000, 'Before hardware works begin.',               'hardware',  'stage_start'),
   (3, '3RD PAYMENT', 3500, 3000, 'Before furniture and built-in installation.', 'furniture', 'stage_start'),
   (4, '4TH PAYMENT',  500,  500, 'Upon handover.',                             'handover',  'stage_done')
 ) as p(seq, label, astrum, embassy, description, stage_code, trigger)
 where o.doc_no in ('TC-SO-2611-040','TC-SO-2611-041','TC-SO-2611-052','TC-SO-2611-053','TC-SO-2611-054',
                    'TC-SO-2611-055','TC-SO-2611-057','TC-SO-2611-059','TC-SO-2611-060','TC-SO-2611-061')
   and not exists (select 1 from scm.reno_doc_instalments x where x.so_doc_no = o.doc_no);
