-- 0530_ir_crm_sku_changes: the SKUs the IR CRM has not been told about yet (user, 23 Dec 2026: "erp 改了价格，crm 马上改").
--
-- A row trigger notes the code of every product whose code, name, price, status or other field the IR CRM shows has
-- changed, whichever screen, import or SQL changed it. After a save the engine's server tells the CRM those codes and
-- marks them told, pending = false (engine/backend/src/conts/ir-crm/push.ts). One row a product at most. Prices are not kept here.
--
-- Read and written only by the server and the trigger: row level security on, no policy.
-- Additive only: one table, one sequence, one function, one trigger.
-- REVERSAL (revert the code first): drop trigger if exists ir_crm_sku_changed on scm.mfg_products;
--   drop function if exists scm.ir_crm_sku_changed(); drop table if exists scm.ir_crm_sku_changes; drop sequence if exists scm.ir_crm_sku_changes_seq;
set local search_path = scm, public, extensions;
set local lock_timeout = '5s';

create sequence if not exists scm.ir_crm_sku_changes_seq;
create table if not exists scm.ir_crm_sku_changes (
  code text primary key,
  seq bigint not null default nextval('scm.ir_crm_sku_changes_seq'),
  pending boolean not null default true,
  changed_at timestamptz not null default now()
);
create index if not exists ir_crm_sku_changes_pending on scm.ir_crm_sku_changes (seq) where pending;
alter table scm.ir_crm_sku_changes enable row level security;
revoke all on scm.ir_crm_sku_changes from anon, authenticated;
revoke all on sequence scm.ir_crm_sku_changes_seq from anon, authenticated;
grant select, update on scm.ir_crm_sku_changes to service_role;

-- Security definer: the person saving a product has no right on the table above. Company 1 is the one the CRM sells from.
create or replace function scm.ir_crm_sku_changed() returns trigger
language plpgsql security definer set search_path = scm, public as $fn$
begin
  if tg_op = 'UPDATE' and (old.company_id, old.code, old.name, old.description, old.category_group, old.sub_category, old.uom, old.status, old.sell_price_sen, old.model_id)
    is not distinct from (new.company_id, new.code, new.name, new.description, new.category_group, new.sub_category, new.uom, new.status, new.sell_price_sen, new.model_id) then
    return null;
  end if;
  if tg_op <> 'INSERT' and old.company_id = 1 then
    insert into scm.ir_crm_sku_changes (code) values (old.code)
    on conflict (code) do update set seq = nextval('scm.ir_crm_sku_changes_seq'), pending = true, changed_at = now();
  end if;
  if tg_op <> 'DELETE' and new.company_id = 1 then
    insert into scm.ir_crm_sku_changes (code) values (new.code)
    on conflict (code) do update set seq = nextval('scm.ir_crm_sku_changes_seq'), pending = true, changed_at = now();
  end if;
  return null;
end $fn$;
revoke all on function scm.ir_crm_sku_changed() from public, anon, authenticated;

drop trigger if exists ir_crm_sku_changed on scm.mfg_products;
create trigger ir_crm_sku_changed after insert or update or delete on scm.mfg_products
  for each row execute function scm.ir_crm_sku_changed();
