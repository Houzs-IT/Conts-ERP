-- 0479_fabric_uses: each fabric says which sales order lines it is for (sofa, bedframe, curtain), ticked in the
-- Fabric Converter, all three by default. The fabric picker on a line offers only fabrics ticked for that line's
-- product. Schema only; 0480 sets the PC151 fabrics and switches the rest off.
--
-- REVERSAL (revert the code first). The demo views read every column, so they are dropped first and rebuilt last:
--   select demo.drop_views();
--   alter table scm.fabric_trackings drop column is_for_sofa, drop column is_for_bedframe, drop column is_for_curtain;
--   select demo.sync();
-- GRANTS: none - new columns on an existing table keep the table's grants.
set local lock_timeout = '5s';

alter table scm.fabric_trackings
  add column if not exists is_for_sofa boolean not null default true,
  add column if not exists is_for_bedframe boolean not null default true,
  add column if not exists is_for_curtain boolean not null default true;

select demo.sync();
