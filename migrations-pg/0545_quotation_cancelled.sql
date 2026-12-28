-- REVERSAL (revert the code first; a cancelled quotation needs another status before the old list comes back):
--   update scm.reno_quotations set status = 'REJECTED' where status = 'CANCELLED';
--   alter table scm.reno_quotations drop constraint if exists reno_quotations_status_check;
--   alter table scm.reno_quotations add constraint reno_quotations_status_check
--     check (status in ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED'));
-- A quotation can be cancelled (owner, 26 Dec 2026: quotations are never deleted; they are rejected, edited as a new
-- revision, or cancelled). Only a draft or sent one, never an accepted one or one made into a sales order: the engine
-- decides that (engine/backend/src/scm/lib/renovation-quotation.ts). A cancelled quotation keeps its number and every
-- revision. The status list only grows, so no row changes. RE-RUN: safe (the check is dropped and added again).
-- APPLY: staging from the branch, then production through "Apply migrations to production" with only=0545 after the
-- merge; the engine deploy refuses to publish while it is pending.

set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

alter table scm.reno_quotations drop constraint if exists reno_quotations_status_check;
alter table scm.reno_quotations add constraint reno_quotations_status_check
  check (status in ('DRAFT', 'SENT', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'CANCELLED'));
