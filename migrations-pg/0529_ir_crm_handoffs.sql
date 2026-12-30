-- 0529_ir_crm_handoffs: quotations the IR CRM sends over to become sales orders (user, 23 Dec 2026: "convert to Sales Order
-- (SO), 然后自动跳转到the conts … 下面的客户资料及品项已经自动填入，他们可以手动调整 … 确认无误后再 create sales order").
--
-- One row per IR CRM quotation (quote_ref). The CRM's server writes it with its own key (IR_CRM_KEY); the salesperson then
-- signs in here and New Sales Order fills its form from it. It is NOT a sales order: nothing is raised until they press
-- Create, and so_doc_no then says which order the quotation became, so a second convert is told so first.
--
-- Read and written only by the engine's server (engine/backend/src/conts/ir-crm): row level security on, no policy.
-- Additive only: one new table.
-- REVERSAL (revert the code first): drop table if exists scm.ir_crm_handoffs;
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create table if not exists scm.ir_crm_handoffs (
  id uuid primary key default gen_random_uuid(),
  quote_ref text not null unique check (length(quote_ref) between 1 and 120),
  payload jsonb not null,
  sent_by text not null default '',
  so_doc_no text,
  so_created_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table scm.ir_crm_handoffs enable row level security;
revoke all on scm.ir_crm_handoffs from anon, authenticated;
grant select, insert, update on scm.ir_crm_handoffs to service_role;
