-- REVERSAL (revert the code first): drop table if exists scm.staff_receipt_split_drafts;
-- Split on a petty cash claim, saved half done (finance, 29 Dec 2026: "add a save draft function when i use the split
-- function"). One draft per claim: the lines as finance left them, who saved them and when. Nothing is booked from it: the
-- claim keeps its own lines until it is checked, and the check removes the draft.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0573, dry run first.
set local lock_timeout = '5s';

create table if not exists scm.staff_receipt_split_drafts (
  receipt_id uuid primary key references scm.staff_receipts(id) on delete cascade,
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  change_total boolean not null default false,
  saved_by text,
  saved_at timestamptz not null default now()
);
alter table scm.staff_receipt_split_drafts owner to scm_engine;
alter table scm.staff_receipt_split_drafts enable row level security;
revoke all on scm.staff_receipt_split_drafts from anon, authenticated;
grant all on scm.staff_receipt_split_drafts to service_role, pos_app;
