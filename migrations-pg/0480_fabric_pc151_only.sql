-- 0480_fabric_pc151_only: in every company that has PC151-xx fabrics (supplier code or fabric code), those are for
-- sofa and bedframe only, and every other fabric of that company is switched off. A PC151 row that was already off
-- stays off (retired twins). Selling colours with no fabric row in that company are switched off too; colours that do
-- have one follow its active flag in the picker, so reactivating a fabric later brings its colour back.
--
-- The flags as they were are kept in scm.fabric_active_before_0480 and scm.fabric_colour_active_before_0480.
-- REVERSAL:
--   update scm.fabric_trackings t
--      set is_active = b.is_active, is_for_sofa = b.is_for_sofa, is_for_bedframe = b.is_for_bedframe,
--          is_for_curtain = b.is_for_curtain
--     from scm.fabric_active_before_0480 b where t.company_id = b.company_id and t.id = b.id;
--   update scm.fabric_colours c set active = b.active from scm.fabric_colour_active_before_0480 b
--     where c.fabric_id = b.fabric_id and c.colour_id = b.colour_id;
--   drop table scm.fabric_active_before_0480, scm.fabric_colour_active_before_0480;
-- GRANTS: none. The two before-tables are read only by the reversal above, never by the app.
set local lock_timeout = '5s';

create table if not exists scm.fabric_active_before_0480 as
  select company_id, id, fabric_code, supplier_code, is_active, is_for_sofa, is_for_bedframe, is_for_curtain
    from scm.fabric_trackings;
create table if not exists scm.fabric_colour_active_before_0480 as
  select company_id, fabric_id, colour_id, active from scm.fabric_colours;

create temporary table pc151_fabric on commit drop as
  select company_id, id from scm.fabric_trackings
   where company_id is not null
     and (supplier_code ~* '^\s*PC\s*151\s*-' or fabric_code ~* '^\s*PC\s*151\s*-');

update scm.fabric_trackings
   set is_for_sofa = true, is_for_bedframe = true, is_for_curtain = false
 where (company_id, id) in (select company_id, id from pc151_fabric);

update scm.fabric_trackings
   set is_active = false
 where company_id in (select company_id from pc151_fabric)
   and (company_id, id) not in (select company_id, id from pc151_fabric);

update scm.fabric_colours c
   set active = false
 where c.company_id in (select company_id from pc151_fabric)
   and not exists (
         select 1 from scm.fabric_trackings t
          where t.company_id = c.company_id
            and upper(trim(t.fabric_code)) = upper(trim(c.colour_id)));
