-- REVERSAL: update scm.so_dropdown_options set active = true
--             where category = 'payment_method' and value = 'Installment'
--                or (category = 'payment_merchant' and value in ('MBB','CIMB','HLB','RHB','Bank Islam','BSN','Alliance','AmBank'));
--           update scm.so_dropdown_options set active = false where category = 'payment_merchant' and value = 'AEON';
-- Payment methods on an order (owner, 30 Nov 2026): Installment is the same as Merchant, whose Plan already holds
-- One-off and 3 to 36 months, so it is no longer offered; the merchant banks are only the two terminals in use, Public
-- and AEON (through Pinelabs). Turned off, not deleted: a payment already saved keeps its method and bank. Only the
-- Conts engine's own options (scm.so_dropdown_options in this database); nothing of Houzs's is touched.
set local search_path = scm, public;
set local lock_timeout = '5s';

update scm.so_dropdown_options set active = false
 where category = 'payment_method' and value = 'Installment' and active;

update scm.so_dropdown_options set active = false
 where category = 'payment_merchant' and value not in ('Public', 'AEON') and active;

update scm.so_dropdown_options set sort_order = 1, active = true
 where category = 'payment_merchant' and value = 'Public';

insert into scm.so_dropdown_options (company_id, category, value, label, sort_order, active)
select c.company_id, 'payment_merchant', 'AEON', 'AEON (Pinelabs)', 2, true
  from (select distinct company_id from scm.so_dropdown_options where category = 'payment_merchant') c
on conflict (company_id, category, value) do update set label = excluded.label, sort_order = excluded.sort_order, active = true;
