-- REVERSAL: update scm.reno_so_contracts set billed_before_golive_sen = 0 where billed_before_golive_sen is null;
--           alter table scm.reno_so_contracts alter column billed_before_golive_sen set not null;
--   Put the engine of before this back first: this one reads that 0 as "nothing billed" and would offer to bill the
--   finished contracts again.
-- 0510_reno_billed_before_golive_not_given: "not given" and "none" are two things in what a renovation contract had billed
-- before go-live, so a contract AutoCount had taken no income of can be billed here.
--
-- Why: AutoCount booked a contract whole when it was signed and took its income from there. The ERP carries on from the
-- income AutoCount had taken (reno_so_contracts.billed_before_golive_sen). Where finance left that blank the column held 0,
-- and 0 was read as "the whole contract is billed" (golive_contract_sen). That is right for the contracts AutoCount had
-- finished, but a contract it had booked and taken no income of yet also needs 0, and then could never be billed.
--
-- What changes: null is "not given" and reads as the whole contract, as before; 0 is none. The contracts that hold 0 beside
-- an amount at go-live become null: 24 on 21 Dec 2026, all finished in AutoCount (nothing left on their advance accounts).
-- A contract AutoCount never had keeps its 0. No figure on any screen moves.
-- The engine of before this reads null and 0 alike, so this runs first and the engine is deployed after it.
set local search_path = scm, public;
set local lock_timeout = '5s';

alter table reno_so_contracts alter column billed_before_golive_sen drop not null;
update reno_so_contracts set billed_before_golive_sen = null where billed_before_golive_sen = 0 and golive_contract_sen > 0;

comment on column reno_so_contracts.billed_before_golive_sen is
  'Income AutoCount had taken of the contract before go-live (sen); the ERP bills the rest. Null: not given, read as the whole contract at go-live. 0: none of it.';
