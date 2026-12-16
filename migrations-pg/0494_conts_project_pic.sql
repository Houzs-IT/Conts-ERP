-- 0494_conts_project_pic: who may be a renovation's Project PIC, read by the engine to shorten the PIC list.
--
-- Property OS's Permissions chart has a "Project PIC" row (area projectPic, set on its own, ticked at Edit). This view
-- resolves it for every account the way functions/_lib/access.ts resolveFor does for one person:
--   owners and renovators: never; Management: always (Full is fixed); cleaning and maintenance: never;
--   desk staff: their own setting first, else the best of their roles (main and extra), each role's position setting
--   before its department's. 'inherit' counts as not set. An own-grant area takes no category baseline.
-- `ticked` is true only for a grant someone set (not Management's fixed Full): the engine shows everyone while no
-- account in the company is ticked, so project creation never meets an empty list.
--
-- APPLY: staging first, then production through the GitHub workflow "Apply migrations to production" with only=0494.
-- REVERSAL:
--   drop view public.conts_project_pic;

set local lock_timeout = '5s';

CREATE OR REPLACE VIEW public.conts_project_pic AS
WITH pic_rule AS (
  SELECT scope, scope_id, level FROM pos.access_rules WHERE area = 'projectPic' AND level <> 'inherit'
), held AS (
  SELECT u.id AS user_id, u.department_id, u.position_id FROM pos.users u
  UNION
  SELECT r.user_id, p.department_id, r.position_id FROM pos.user_roles r JOIN pos.positions p ON p.id = r.position_id
), person AS (
  SELECT u.id, u.role,
         coalesce(d.kind, CASE u.role WHEN 'management' THEN 'management' WHEN 'housekeeper' THEN 'cleaning'
                                      WHEN 'technician' THEN 'maintenance' ELSE 'staff' END) AS kind,
         own.level AS own_level,
         EXISTS (
           SELECT 1 FROM held h
            WHERE h.user_id = u.id
              AND coalesce((SELECT pr.level FROM pic_rule pr WHERE pr.scope = 'position' AND pr.scope_id = h.position_id),
                           (SELECT dr.level FROM pic_rule dr WHERE dr.scope = 'department' AND dr.scope_id = h.department_id))
                  IN ('edit', 'full')) AS role_grants
    FROM pos.users u
    LEFT JOIN pos.departments d ON d.id = u.department_id
    LEFT JOIN pic_rule own ON own.scope = 'user' AND own.scope_id = u.id
)
SELECT id AS user_id,
       CASE WHEN role IN ('owner', 'renovator') THEN false
            WHEN kind = 'management' THEN true
            WHEN kind <> 'staff' THEN false
            WHEN own_level IS NOT NULL THEN own_level IN ('edit', 'full')
            ELSE role_grants END AS holds,
       (role NOT IN ('owner', 'renovator') AND kind = 'staff'
        AND CASE WHEN own_level IS NOT NULL THEN own_level IN ('edit', 'full') ELSE role_grants END) AS ticked
  FROM person;

REVOKE ALL ON public.conts_project_pic FROM public, anon, authenticated;
GRANT SELECT ON public.conts_project_pic TO scm_engine, service_role;
