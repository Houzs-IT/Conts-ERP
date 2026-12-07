-- APPLIED to production on 7 Dec 2026 (20:02 Malaysian time) as migration 0450d (migrate-production.yml,
-- --only=0450c,0450d, the dry run first), after #1597 was merged. 0450c, the not_renewed column, went just before it and
-- stays in migrations-pg. Kept here, not in migrations-pg: a one-off change of production rows; public.pos_migrations
-- keeps its row. That run then stopped at 0451 ("edited after it ran"), not part of this fix.
-- Checked after (read only): wb-contract-8th-a2907 ends on 2026-07-31 with not_renewed 1, still the unit's current
-- contract, RM 2,500.00 a month from 1 Nov 2024, with its history line ("Data fix 0450d"); it is the only contract
-- marked not renewed. The owner's statements are as they were: October final at RM 2,500.00, November a draft at
-- RM 2,420.00 (made on 13 Nov 2026). The live Unit report: July RM 2,500.00 as before; August and September not listed;
-- October RM 2,500.00 (locked); November no rent, the 13 Nov Basic clean (RM 80.00) as a company cost; December not
-- listed.
--
-- 0450d_a2907_tenancy_ended_july: 8TH-A2907 (A-29-07, 8th Stellar)'s long-term let ends on 31 Jul 2026, not renewed.
-- chew, 7 Dec 2026, of its RM 2,500.00 on the Unit report's Own use: "已经不付了", then "付到7月罢了": the company paid
-- its owner the rent until July 2026.
--
-- The contract (wb-contract-8th-a2907, LT, a long-term let from 1 Nov 2024 to 31 Oct 2029, RM 2,500.00 a month) becomes:
-- ends 31 Jul 2026, not renewed (0450c). With the code of the same change the rent stops at the end date:
--   August and September 2026: no rent. Neither month has a statement for the owner; the unit leaves the Unit report.
--   October 2026: unchanged. Its income is locked with the rent at RM 2,500.00 (a locked month keeps its rent, on the
--     Unit report too) and its statement is final; a month before report.lateFrom (2026-11) carries no late change on.
--     October is put right on October itself, by unlocking, if at all.
--   November 2026: no rent. A long-term let's costs are the company's, so the 13 Nov Basic clean (RM 80.00) is not
--     the owner's: the Unit report lists the unit for it as a company cost, with nothing to the owner. The owner's
--     November draft (made on 13 Nov 2026, RM 2,420.00) is not made again: a month's statements are built only for
--     owners with something in it, so that draft stays as it is until it is deleted, and is not to be made final.
--   December 2026 on: no rent; the unit leaves the Unit report.
-- July 2026 and before are unchanged. The contract gets a history line, as the Contract tab writes one.
--
-- Pre-checks: the contract is the unit's current one and is as checked on 7 Dec 2026, and no statement of the owner from
-- August 2026 on is sent or paid. Already ended this way: nothing to do. On an empty database (the contract is not there)
-- nothing changes. Anything else stops it with nothing changed.
--
-- Numbered 0450d (after 0450c, which adds the column), not 0454: every migrate run stops at 0451, and a file sorted
-- before it still applies; the run then ends red at 0451.
--
-- REVERSAL:
--   update pos.owner_contracts set ends_on = '2029-10-31', not_renewed = 0 where id = 'wb-contract-8th-a2907';
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0450c,0450d, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  c record;
  bad text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  select * into c from owner_contracts where id = 'wb-contract-8th-a2907' for update;
  if not found then
    raise notice '0450d: the contract of 8TH-A2907 is not here (an empty database): nothing to do';
    return;
  end if;
  if left(c.ends_on, 10) = '2026-07-31' and c.not_renewed = 1 then
    raise notice '0450d: 8TH-A2907''s contract already ends on 31 Jul 2026, not renewed: nothing to do';
    return;
  end if;

  -- As checked on 7 Dec 2026: the unit's current contract, a long-term let of RM 2,500.00 from 1 Nov 2024 to 31 Oct 2029.
  if c.unit_id is distinct from 'wb-unit-8th-a2907' or c.revenue_model is distinct from 'long_term' or c.grr_amount is distinct from 250000
     or left(c.starts_on, 10) is distinct from '2024-11-01' or left(c.ends_on, 10) is distinct from '2029-10-31' or c.not_renewed <> 0 then
    raise exception '0450d: 8TH-A2907''s contract is not as checked on 7 Dec 2026: unit %, model %, rent %, % to %, not renewed %',
      c.unit_id, c.revenue_model, c.grr_amount, c.starts_on, c.ends_on, c.not_renewed;
  end if;
  if not exists (select 1 from units u where u.id = 'wb-unit-8th-a2907' and u.contract_id = c.id) then
    raise exception '0450d: wb-contract-8th-a2907 is no longer 8TH-A2907''s current contract';
  end if;
  -- No statement of the owner from August 2026 on has gone out.
  select string_agg(left(s.period_start::text, 7) || ' ' || s.state, ', ') into bad
    from owner_statements s
   where s.owner_id = c.owner_id and s.period_start::text >= '2026-08-01' and s.state in ('sent', 'paid');
  if bad is not null then raise exception '0450d: a statement of the owner from August 2026 on is already sent or paid: %', bad; end if;

  update owner_contracts set ends_on = '2026-07-31', not_renewed = 1 where id = c.id;
  insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at) values
    (null, 'Data fix 0450d', 'contract.update', 'owner_contracts', c.id,
     jsonb_build_object('endsOn', '2029-10-31', 'notRenewed', false)::text,
     jsonb_build_object('unitId', 'wb-unit-8th-a2907', 'endsOn', '2026-07-31', 'notRenewed', true, 'reason', 'Rent paid until July 2026')::text,
     'system', stamp);
  raise notice '0450d: 8TH-A2907''s long-term let ends on 31 Jul 2026, not renewed: no rent from August 2026 (was RM 2,500.00 a month to 31 Oct 2029)';
end $$;
