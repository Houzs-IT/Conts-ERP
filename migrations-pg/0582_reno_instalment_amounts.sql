-- 0582_reno_instalment_amounts: the exact RM agreed for a payment of a renovation contract.
--
--   scm.reno_doc_instalments.amount_sen   the payment's agreed amount, gross of contract credit notes; null = worked out from
--                                         pct_bp, as every payment is today. Set only by "Change payment term" on a signed
--                                         order, which keeps pct_bp in step with it.
--
-- Read and written by engine/backend/src/scm/lib/renovation-signed-terms.ts, read wherever a schedule's amounts are worked
-- out (scm/shared/renovation-money.ts). Additive only: one column, no row changes.
-- The engine selects this column, so apply this BEFORE the code that reads it is deployed.
-- REVERSAL (revert the code first): select demo.drop_views(); alter table scm.reno_doc_instalments drop column if exists amount_sen; select demo.sync();
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0582_reno_instalment_amounts, the dry run first.
set local lock_timeout = '5s';

select demo.drop_views();
alter table scm.reno_doc_instalments add column if not exists amount_sen bigint;
select demo.sync();

notify pgrst, 'reload schema';
