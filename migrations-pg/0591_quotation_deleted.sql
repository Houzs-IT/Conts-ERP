-- REVERSAL (revert the code first; a deleted quotation goes back to Draft, the only status it can be deleted from):
--   update scm.reno_quotations set status = 'DRAFT', deleted_at = null where status = 'DELETED';
--   alter table scm.reno_quotations drop constraint if exists reno_quotations_deleted_at_check;
--   alter table scm.reno_quotations drop column if exists deleted_at;
--   alter table scm.reno_quotations drop constraint if exists reno_quotations_status_check;
--   alter table scm.reno_quotations add constraint reno_quotations_status_check
--     check (status in ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'));
-- A deleted quotation is kept for 7 days and can be restored (CONTS-0158). deleted_at says when it was deleted; the
-- daily clean-up removes the ones past it (engine/backend/src/scm/lib/renovation-quotation.ts purgeDeletedQuotations).
-- The status list only grows and the column starts empty, so no row changes. RE-RUN: safe.
-- APPLY: staging from the branch, then production through "Apply migrations to production" with only=0591 after the
-- merge; the engine deploy refuses to publish while it is pending.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.reno_quotations add column if not exists deleted_at timestamptz;

alter table scm.reno_quotations drop constraint if exists reno_quotations_status_check;
alter table scm.reno_quotations add constraint reno_quotations_status_check
  check (status in ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED', 'DELETED'));

alter table scm.reno_quotations drop constraint if exists reno_quotations_deleted_at_check;
alter table scm.reno_quotations add constraint reno_quotations_deleted_at_check
  check ((status = 'DELETED') = (deleted_at is not null));
