-- A paint SKU is bought and counted by the tin, but its unit said litre: one 18L tin read "1 L" on an order.
-- Sets the unit to CAN ("Can / tin"). New document lines read the new unit; lines already saved keep theirs.
-- Each SKU is queued once for the IR CRM (trigger of 0530 watches uom).
--
-- REVERSAL: update scm.mfg_products set uom = 'L' where uom = 'CAN' and category_group = 'RAW' and code ~ '^PNT-(NIP|JOT|DUL)-.+-\d+(\.\d+)?L$';
set local lock_timeout = '5s';

update scm.mfg_products set uom = 'CAN'
 where uom = 'L' and category_group = 'RAW' and code ~ '^PNT-(NIP|JOT|DUL)-.+-\d+(\.\d+)?L$';

select demo.sync();
