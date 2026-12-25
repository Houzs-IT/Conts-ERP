import { test } from 'node:test';
import assert from 'node:assert/strict';
import { o2Label } from './o2Label.ts';

test('the owner report prints only the item', () => {
  assert.equal(o2Label('Paid by the company, recovered from the owner: SERVICE CHARGE NOV26 (HPV-2611-082)'), 'SERVICE CHARGE NOV26');
  assert.equal(o2Label('Paid by the company, recovered from the owner: SERVICE CHARGE AND SINKING FUND NOV26 - CONTINEW B3-1 (TC-HPV-2611-5)'), 'SERVICE CHARGE AND SINKING FUND NOV26 - CONTINEW B3-1');
  assert.equal(o2Label('Water Oct 2026 (PERBADANAN PENGURUSAN RESIDENSI SKYLINE), paid by the owner'), 'Water Oct 2026');
  assert.equal(o2Label('Water Oct 2026 (Pantai Berkat Sdn Bhd (The Management of DK Impian)), paid by the owner'), 'Water Oct 2026');
  assert.equal(o2Label('Internet Nov 2026 (Unifi (TM Technology Services Sdn Bhd)): the owner\'s own part'), 'Internet Nov 2026');
  assert.equal(o2Label('Electricity Nov 2026 (Tenaga Nasional Berhad), this unit\'s RM 40.00, paid by the owner'), 'Electricity Nov 2026, this unit\'s RM 40.00');
  assert.equal(o2Label('Water Oct 2026, paid by the owner'), 'Water Oct 2026');
});

test('a line typed by hand prints as it is', () => {
  for (const d of ['TNB NOV 2026', 'RENOVATION BALANCE DEDUCTION (3 of 6)', 'Water 1/9–30/9: 5 of 30 days outside the contract', 'CLEANING FEE (1-15 NOV)'])
    assert.equal(o2Label(d), d);
});
