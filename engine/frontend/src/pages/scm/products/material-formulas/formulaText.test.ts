import { expect, test } from 'vitest';
import type { MaterialFormula } from '../../../../vendor/shared/material-formula';
import { describeFormula, explainQuantity, findFormulaError, listFormulaNames, listMeasurementNames, parseTypedAmount, showStoredFormula, storeShownFormula, type MeasuredWork } from './formulaText';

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
  expect(explainQuantity(channel, partition, { left: 150, right: 150 }, null)).toEqual({ ok: true, quantity: 78, working: 'round up (300 / 24) × 6' });
  expect(explainQuantity({ ...channel, formula: '{area} / 24' }, partition, { left: 150, right: 150 }, null)).toEqual({ ok: true, quantity: 13, working: '300 / 24 = 12.5' });
});
test('one formula divides by the number on each SKU', () => {
  const area = { left: 150, right: 150 };
  const board = { ...channel, formula: storeShownFormula('{Partition area} / {SKU covers}', listFormulaNames(partition)) };
  expect(board.formula).toBe('{area} / {sku_covers}');
  expect(describeFormula(board, partition)).toBe('Partition area / SKU covers, rounded up');
  expect(explainQuantity(board, partition, area, { amount: 24, unit: 'sqft' })).toEqual({ ok: true, quantity: 13, working: '300 / 24 = 12.5' });
  expect(explainQuantity({ ...board, formula: 'roundup({area} / {sku_covers}) * 6' }, partition, area, { amount: 24, unit: 'sqft' })).toMatchObject({ quantity: 78 });
  expect(explainQuantity(board, partition, area, null)).toEqual({ ok: false, message: 'Type how much one piece covers on this SKU.' });
  expect(explainQuantity(board, partition, area, { amount: 24, unit: 'ft' })).toEqual({ ok: false, message: 'SKU is in ft, this formula is in sqft.' });
});
test.each([[50, 1, 'ft', '{size} / {sku_covers}', 8, 7], [500, 2, 'sqft', '{size} * {coats} * 1.05 / {sku_covers}', 560, 2], [500, 2, 'sqft', '{size} * {coats} * 1.05 / {sku_covers}', 2240, 1]] as const)(
  '%s with %s coats in %s: %s at %s gives %s', (size, coats, unit, formula, amount, quantity) => {
    const work: MeasuredWork = { measurements: [{ key: 'size', label: 'Size', unit, startsAt: null }, { key: 'coats', label: 'Coats', unit: '', startsAt: null }], totals: [] };
    expect(explainQuantity({ ...channel, basedOn: 'size', formula }, work, { size, coats }, { amount, unit })).toMatchObject({ quantity });
  },
);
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
