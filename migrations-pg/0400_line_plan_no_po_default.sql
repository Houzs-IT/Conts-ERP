-- REVERSAL: update scm.reno_beta_line_plans set no_po = false where no_po is null;
--           alter table scm.reno_beta_line_plans alter column no_po set default false, alter column no_po set not null;
-- A project line's "No PO" on the PO tab can now be left to the system (owner, 29 Nov 2026): NULL means the default for
-- the SKU (in-house services such as project management and Airbnb setup start as No PO, everything else needs a PO);
-- true / false is what someone chose on the PO tab. Rows that never chose (false came from the old default) become
-- NULL, which reads the same for every line except the in-house services.
set local search_path = scm, public, extensions;

alter table scm.reno_beta_line_plans alter column no_po drop not null, alter column no_po drop default;
update scm.reno_beta_line_plans set no_po = null where no_po = false;
