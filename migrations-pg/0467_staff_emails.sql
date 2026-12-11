-- 0467_staff_emails: finance's own record of each staff member's email (finance, 11 Dec 2026: "under finance module, add
-- a setup for staff email for us to refer. then the email would be displayed on the payment voucher page also").
--
--   scm.staff_emails   one row per company and staff member (pos.users id, as scm.staff_bank_details): the email finance
--                      keeps for them. Finance > Staff emails lists every active staff member with this email, else the
--                      email they sign in with; Payment vouchers shows the requester's beside the Requester column.
--
-- GRANTS: as scm.staff_receipt_recoveries (0363): RLS on, nothing for anon or authenticated, all for the app roles.
-- REVERSAL: drop table scm.staff_emails;
create table if not exists scm.staff_emails (
  company_id bigint not null references public.companies(id),
  user_id text not null,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  updated_by text,
  updated_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
alter table scm.staff_emails enable row level security;
revoke all on scm.staff_emails from anon, authenticated;
grant all on scm.staff_emails to service_role, pos_app;
