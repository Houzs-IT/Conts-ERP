-- REVERSAL (revert the code first):
--   alter table scm.payment_request_files drop column if exists revision_id;
--   drop table if exists scm.payment_request_revisions;
-- A supplier's revised quotation or invoice on a request already booked as an AP invoice (finance, 31 Dec 2026: "the
-- deposit has been paid but the quotation changes"; "it could be invoice as well"). One row per document sent: the
-- requester uploads it (REVIEW, or FINANCE when the request needs no reviewer), the reviewer puts the PO right and sends
-- it on (FINANCE), finance checks the lines and accepts it (ACCEPTED: the bill, its ledger and what is still to pay
-- change) or sends it back (RETURNED); the requester may take it back while it is with the reviewer (WITHDRAWN).
-- Its papers are the request's own files, marked with the revision they came with.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0587, dry run first.
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create table if not exists scm.payment_request_revisions (
  id uuid primary key default gen_random_uuid(),
  company_id bigint not null references public.companies(id),
  request_id uuid not null references scm.payment_requests(id) on delete cascade,
  ap_invoice_id uuid not null references scm.ap_invoices(id),
  revision_no integer not null check (revision_no > 0),
  kind text not null check (kind in ('QUOTATION', 'INVOICE')),
  status text not null check (status in ('REVIEW', 'FINANCE', 'RETURNED', 'WITHDRAWN', 'ACCEPTED')),
  old_total_sen bigint not null check (old_total_sen >= 0),
  new_total_sen bigint not null check (new_total_sen > 0),
  note text not null,
  -- What the system read on the new paper and on the one it replaces: { new: {...}, old: {...} }.
  reads jsonb,
  -- The purchase orders this document is for, and what each stood at when it was sent (so what was changed shows).
  po_ids uuid[] not null default '{}',
  po_snapshot jsonb not null default '{}'::jsonb,
  po_changes jsonb,
  no_po_needed boolean not null default false,
  sent_by text not null,
  sent_by_name text,
  sent_at timestamptz not null default now(),
  reviewed_by text,
  reviewed_at timestamptz,
  decided_by text,
  decided_at timestamptz,
  reason text,
  -- What accepting did: the ledger entry, the credit note, the deposit and balance before and after.
  accepted_result jsonb,
  updated_at timestamptz not null default now(),
  unique (request_id, revision_no)
);
create unique index if not exists payment_request_revisions_one_waiting on scm.payment_request_revisions (request_id) where status in ('REVIEW', 'FINANCE');
create index if not exists payment_request_revisions_waiting on scm.payment_request_revisions (company_id, status);
create index if not exists payment_request_revisions_bill on scm.payment_request_revisions (ap_invoice_id);
alter table scm.payment_request_revisions owner to scm_engine;
alter table scm.payment_request_revisions enable row level security;
revoke all on scm.payment_request_revisions from anon, authenticated;
grant all on scm.payment_request_revisions to service_role, pos_app;

alter table scm.payment_request_files add column if not exists revision_id uuid references scm.payment_request_revisions(id) on delete set null;

notify pgrst, 'reload schema';
