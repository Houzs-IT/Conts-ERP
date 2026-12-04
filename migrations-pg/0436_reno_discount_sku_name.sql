-- REVERSAL: update scm.mfg_products set name = 'Renovation document discount' where code = 'RENO-DISCOUNT' and name = 'Discount';
update scm.mfg_products set name = 'Discount'
 where code = 'RENO-DISCOUNT' and name = 'Renovation document discount';
