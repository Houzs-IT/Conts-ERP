import { expect, test } from 'vitest';
import type { MaterialFormula } from '../../../../vendor/shared/material-formula';
import { describeFormula, explainQuantity, findFormulaError, listMeasurementNames, parseTypedAmount, showStoredFormula, storeShownFormula, type MeasuredWork } from './formulaText';

const partition: MeasuredWork = {
  measurements: [{ key: 'left', label: 'Left side', unit: 'sqft', startsAt: null }, { key: 'right', label: 'Right side', unit: 'sqft', startsAt: null }],
  totals: [{ key: 'area', label: 'Partition area', unit: 'sqft', formula: '{left} + {right}' }],
};
const channel: MaterialFormula = { id: 'channel', name: 'Channel', skuCodes: ['PTN-1'], basedOn: 'area', formula: 'roundup({area} / 24) * 6', rounding: 'up' };
const names = listMeasurementNames(partition);

test('a formula is shown with names and stored with keys', () => {
  expect(showStoredFormula(channel.formula, names)).toBe('roundup({Partition area} / 24) × 6');
  expect(storeShownFormula('roundup({partition AREA} / 24) × 6', names)).toBe('roundup({area} / 24) × 6');
});
test('the answer shows the working and any rounding', () => {
  expect(explainQuantity(channel, partition, { left: 150, right: 150 }, 'pcs')).toEqual({ ok: true, text: 'round up (300 / 24) × 6 = 78 pcs' });
  expect(explainQuantity({ ...channel, formula: '{area} / 24' }, partition, { left: 150, right: 150 }, 'pcs')).toEqual({ ok: true, text: '300 / 24 = 12.5, rounded up to 13 pcs' });
});
test('the plain wording says rounded up only when the formula can end in a part', () => {
  expect(describeFormula(channel, partition)).toBe('round up (Partition area / 24) × 6');
  expect(describeFormula({ ...channel, formula: '{area} / 24' }, partition)).toBe('Partition area / 24, rounded up');
});
test('a total cannot use itself or a name nobody has', () => {
  expect(findFormulaError('{area} + 1', names.slice(0, 2), names)).toContain('is this total or one further down');
  expect(findFormulaError('{Floor} + 1', names)).toContain('is not one of the measurements');
});
test('typed amounts take thousands commas and refuse decimal commas', () => {
  expect(parseTypedAmount('1,000')).toEqual({ amount: 1000, message: '' });
  expect(parseTypedAmount('2,5').message).toBe('Use a full stop for decimals, like 2.5.');
});
