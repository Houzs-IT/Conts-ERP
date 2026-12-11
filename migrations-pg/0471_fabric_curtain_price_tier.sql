-- 0471_fabric_curtain_price_tier: a curtain price tier on each fabric in the Fabric Converter, beside the sofa and
-- bedframe tiers. Curtain / blinds sales order lines pick from the same fabric codes as sofas. The tier is a label for
-- now: no price reads it. Every fabric starts at PRICE_2, as the other two tiers do.
--
-- REVERSAL (revert the code first). The demo views read every column, so they are dropped first and rebuilt last:
--   select demo.drop_views();
--   alter table scm.fabric_trackings drop column curtain_price_tier;
--   select demo.sync();
-- GRANTS: none - a new column on an existing table keeps the table's grants.
set local lock_timeout = '5s';
alter table scm.fabric_trackings add column if not exists curtain_price_tier scm.fabric_price_tier default 'PRICE_2';
select demo.sync();
