import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessMapping, splitHeader, planImport, maskedCode } from './accessImport.ts';

const HEADER = ['Building', 'Room Type', 'Unit Name', 'Main Door Passcode', 'Mailbox Passcode', 'Mailbox No', 'WiFi Username', 'WiFi Password', 'Parking', 'Main Door Passcode 2'];
const UNITS = [
  { id: 'e1', unitNumber: 'A-11-05', propertyName: 'SKYLINE EMBASSY' },
  { id: 'e2', unitNumber: 'B-50-03A (A)', propertyName: 'SKYLINE EMBASSY' },
  { id: 't1', unitNumber: 'A-11-06', propertyName: 'Trion KL' },
  { id: 'f1', unitNumber: 'A-11-06', propertyName: 'Trofi 2' },
];
const row = (building, unit, ...codes) => [building, '1B1B', unit, ...codes];
const plan = (rows, existing = [], mapping = guessMapping(HEADER)) => planImport(rows, mapping, 2, UNITS, existing);

test('findsEveryColumnOfAStreamHostExport', () => {
  assert.deepEqual(guessMapping(HEADER), { building: 0, unit: 2, mainDoor: 3, mailbox: 4, mailboxNo: 5, wifiName: 6, wifiPassword: 7, lockbox: 9 });
  assert.deepEqual(guessMapping(['unit', 'passcode', 'passcode 2', 'mailbox_pass', 'wifi user', 'wifi pass']), { unit: 0, mainDoor: 1, lockbox: 2, mailbox: 3, wifiName: 4, wifiPassword: 5 });
});

test('skipsATitleAboveTheHeaderRow', () => {
  const { header, rows, firstRow } = splitHeader([['Export 2026'], HEADER, row('Embassy', 'A-11-05')]);
  assert.equal(header[2], 'Unit Name');
  assert.equal(rows.length, 1);
  assert.equal(firstRow, 3);
});

test('findsTheHeaderUnderATitleEvenWhenTheUnitColumnHasAnotherName', () => {
  const { header, firstRow } = splitHeader([['Export'], [], ['Property', 'Name of unit', 'Passcode'], ['Embassy', 'A-11-05', 123]]);
  assert.deepEqual([header, firstRow], [['Property', 'Name of unit', 'Passcode'], 4]);
  assert.deepEqual(splitHeader([]), { header: [], rows: [], firstRow: 2 });
});

test('plansFourItemsForAUnitWithNothingRecorded', () => {
  const { items, skipped } = plan([row('Embassy', 'A11-05', '0123#', '456', 'A11-05', 'Net_A', 'pw one', '2', '789')]);
  assert.equal(skipped.length, 0);
  assert.deepEqual(items.map(i => [i.body.kind, i.body.label, i.body.secret, i.unitId, i.preselected]), [
    ['smartlock_pin', 'Main door', '0123#', 'e1', true],
    ['mailbox_pin', 'Mailbox no. A11-05', '456', 'e1', true],
    ['lockbox_pin', 'Lockbox (inside mailbox)', '789', 'e1', true],
    ['wifi', 'Net_A', 'pw one', 'e1', true],
  ]);
});

test('neverReplacesACodeThatIsAlreadyRecorded', () => {
  const existing = [{ unitId: 'e1', kind: 'main_door_key', label: 'Door', secret: '••1' }, { unitId: 'e1', kind: 'wifi', label: 'Old', secret: '••2' }];
  const { items, alreadyRecorded } = plan([row('Embassy', 'A-11-05', '1234', '', '', 'Net', 'pw', '', '')], existing);
  assert.deepEqual(items, []);
  assert.equal(alreadyRecorded, 2);
});

test('addsAMissingCodeUntickedWhenTheUnitHasOtherAccess', () => {
  const existing = [{ unitId: 'e1', kind: 'main_door_key', label: 'Main door key', secret: '' }];
  const { items } = plan([row('Embassy', 'A-11-05', '1234')], existing);
  assert.deepEqual(items.map(i => [i.body.kind, i.preselected]), [['smartlock_pin', false]]);
});

test('usesTheBuildingToTellTwoUnitsWithTheSameNumberApart', () => {
  assert.equal(plan([row('Trion', 'A-11-06', '1234')]).items[0].unitId, 't1');
  const noBuilding = { ...guessMapping(HEADER), building: undefined };
  const { items, skipped } = plan([row('Trion', 'A-11-06', '1234')], [], noBuilding);
  assert.equal(items.length, 0);
  assert.match(skipped[0].reason, /More than one building/);
});

test('reportsUnknownUnitsAndTextThatIsNoCodeWithoutQuotingIt', () => {
  const { items, skipped } = plan([row('Embassy', 'C-46-01', '1234'), row('Embassy', 'B-50-03A (A)', 'ask reception', '', '', '', 'secretpw')]);
  assert.equal(items.length, 0);
  assert.deepEqual(skipped.map(s => [s.row, s.unit]), [[2, 'C-46-01'], [3, 'B-50-03A (A)'], [3, 'B-50-03A (A)']]);
  assert.doesNotMatch(JSON.stringify(skipped), /ask reception|secretpw|1234/);
});

test('treatsDashAndNaAsEmpty', () => {
  const { items, skipped } = plan([row('Embassy', 'A-11-05', '-', 'N/A', '', '', '', '', 'nil')]);
  assert.deepEqual([items, skipped], [[], []]);
});

test('warnsAboutALostZeroAndUnwrapsSpreadsheetText', () => {
  const { items } = plan([row('Embassy', 'A-11-05', 123, '="0456"', '', '', '', '', "'0789")]);
  assert.deepEqual(items.map(i => [i.secret, i.warning !== null]), [['123', true], ['0456', false], ['0789', false]]);
});

test('leavesOutAUnitListedTwiceWithDifferentCodes', () => {
  const { items, skipped } = plan([row('Embassy', 'A-11-05', '1111'), row('Embassy', 'A-11-05', '2222')]);
  assert.equal(items.length, 0);
  assert.match(skipped[0].reason, /more than once/);
  assert.equal(plan([row('Embassy', 'A-11-05', '1111'), row('Embassy', 'A-11-05', '1111')]).items.length, 1);
});

test('masksTheWholeCode', () => {
  assert.equal(maskedCode('0123#'), '••••• (5 characters)');
});
