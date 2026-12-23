-- APPLIED to production on 23 Dec 2026 (10:00 Malaysian time) as migration 0524_lt_cost_locks_keep_company_costs
-- (migrate-production.yml, --only=0524_lt_cost_locks_keep_company_costs, the dry run first, which had it as the only one
-- pending), after #1875 was merged. Kept here, not in migrations-pg: a one-off change of production rows;
-- public.pos_migrations keeps its row. The run ended green. Checked right after (read only): 129 locks filled with 546
-- costs, the same as counted just before it ran, none of them entered after its lock. On the Unit report the long-term
-- units' cleaning, utilities and other costs of October and November add up to their expenses again, and November's
-- income and owners' rent read the same as before it.
-- A long-term let's cost locks keep the company's costs, so a locked month still shows them on the Unit report.
--
-- The Unit report reads a long-term let (LT) as traded: its cleaning, utilities and Add. ded. are the company's costs
-- (chew, 21 Dec 2026: "照理，它的清洁费、水电费全部都是我们公司自己承担"), shown on its row while the month is open.
-- Locking one of those categories kept what the owner's statement deducts, which for an LT is nothing, so once locked
-- the row read 0: every LT cost lock of October and November 2026 is empty. From this change a lock keeps the costs the
-- row shows (functions/_lib/ownerLocks.ts lockStage). This fills the locks taken before it with the costs such a lock
-- keeps: the unit's costs charged to the owner, not record only, deducted in the lock's month, in the lock's category
-- (stageLocks.ts costStageOf, as 0323's trigger), each as the lock stores a cost (ownerStatement.ts CostRow).
--
-- Only owner_report_locks.frozen of cleaning, utilities and additional locks whose costs are empty and whose unit was an
-- LT that month (its contract for the month as ownerStatement.ts unitForMonth picks it) changes; a lock with no such
-- cost stays as it is. Each lock filled is marked filled_by 0524. Nothing the owner is paid changes: an LT's statement
-- takes none of these costs (computeUnitMonth), and the late update compares statements only (ownerLocks.ts syncLate).
-- The costs today are the costs at the lock: a cost entered for a locked month goes to the next open month
-- (expenses_deduct_month), and none of these costs was entered after its lock (checked on production, 22 Dec 2026).
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0524, dry run first. Safe to
-- run again: a filled lock is no longer empty.
-- REVERSAL: update owner_report_locks set frozen = jsonb_set(frozen - 'filled_by', '{costs}', '[]'::jsonb)
--           where frozen->>'filled_by' = '0524';
set local search_path = pos;
set local lock_timeout = '5s';

with empty_locks as (
  select l.id, l.unit_id, l.month, l.stage, l.month || '-01' as month_start,
         to_char((l.month || '-01')::date + interval '1 month', 'YYYY-MM-DD') as month_end_ex
    from owner_report_locks l
   where l.stage in ('cleaning', 'utilities', 'additional')
     and jsonb_array_length(coalesce(l.frozen->'costs', '[]'::jsonb)) = 0
), with_model as (
  -- unitForMonth: the unit's contract, unless it starts after the month; then an earlier one that covers the month,
  -- the latest first, and the unit's contract again when none does.
  select x.*,
         case
           when c.id is null then null
           when c.starts_on is null or left(c.starts_on::text, 10) < x.month_end_ex then c.revenue_model
           else coalesce((select h.revenue_model from owner_contracts h
                           where h.unit_id = x.unit_id and h.id <> c.id and h.starts_on is not null
                             and left(h.starts_on::text, 10) < x.month_end_ex
                             and (h.ends_on is null or left(h.ends_on::text, 10) >= x.month_start)
                           order by h.starts_on desc, h.created_at desc limit 1), c.revenue_model)
         end as revenue_model
    from empty_locks x
    join units u on u.id = x.unit_id
    left join owner_contracts c on c.id = u.contract_id
), kept as (
  select w.id,
         jsonb_agg(jsonb_build_object(
           'id', e.id, 'unit_id', e.unit_id, 'category', e.category, 'description', e.description, 'amount', e.amount,
           'incurred_on', left(e.incurred_on, 10), 'deduct_month', e.deduct_month, 'rolled', e.rolled,
           'reference', e.reference, 'task_kind', t.kind) order by e.incurred_on, e.id) as costs
    from with_model w
    join expenses e on e.unit_id = w.unit_id and e.deduct_month = w.month and e.charge_to = 'owner' and not e.record_only
    left join tasks t on t.id = e.task_id
   where w.revenue_model = 'long_term'
     and w.stage = case
                     when e.category in ('cleaning', 'housekeeping') then 'cleaning'
                     when e.category in ('electricity', 'water', 'internet', 'sewerage') then 'utilities'
                     when e.category = 'utilities' and e.description ~* '(indah|sewer|iwk)' then 'utilities'
                     else 'additional'
                   end
   group by w.id
)
update owner_report_locks l
   set frozen = jsonb_set(l.frozen, '{costs}', k.costs) || jsonb_build_object('filled_by', '0524')
  from kept k
 where l.id = k.id;
