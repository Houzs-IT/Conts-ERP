-- REVERSAL: update scm.reno_quotation_templates set kind = 'PACKAGE' where kind = 'PACKAGE_KIT';
--   alter table scm.reno_quotation_templates drop constraint if exists reno_quotation_templates_kind_ck;
--   alter table scm.reno_quotation_templates add constraint reno_quotation_templates_kind_ck check (kind in ('PACKAGE', 'KIT'));
-- Third package kind: Package and Kit (PKG- code, some lines in areas, some in an unnamed section). Code numbering in
-- reno_templates_package_sync already counts every PKG- code whatever its kind, so it is left as is.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.reno_quotation_templates drop constraint if exists reno_quotation_templates_kind_ck;
alter table scm.reno_quotation_templates add constraint reno_quotation_templates_kind_ck check (kind in ('PACKAGE', 'KIT', 'PACKAGE_KIT'));
