import { describe, expect, it } from 'vitest';
import { matchBinding, matchProduct, matchSupplier } from './receiptPoAutofill';

const sup = (id: string, code: string, name: string) => ({ id, code, name });
const bind = (item_code: string, material_name: string, supplier_sku = '') => ({ item_code, material_name, supplier_sku });

describe('matchSupplier', () => {
  const list = [sup('1', 'DH01', 'Demo Hardware Sdn Bhd'), sup('2', 'KL02', 'KL Hardware Trading'), sup('3', 'AB03', 'Ace Builders')];
  it('takes the same name, ignoring case and Sdn Bhd', () => expect(matchSupplier('DEMO HARDWARE', list)?.id).toBe('1'));
  it('takes the only creditor holding all the shop\'s words', () => expect(matchSupplier('Ace', list)?.id).toBe('3'));
  it('leaves it blank when two creditors fit', () => expect(matchSupplier('Hardware', list)).toBeNull());
  it('leaves it blank with no shop name', () => expect(matchSupplier(null, list)).toBeNull());
});

describe('matchBinding', () => {
  const list = [bind('SCR-440', 'Screw 4x40 box', 'S440'), bind('PLUG-6', 'Wall plug 6mm'), bind('SCR-450', 'Screw 4x50 box'), bind('SIL', 'Silicone')];
  it('takes an item code written in the line', () => expect(matchBinding('2 boxes SCR-440', list)?.item_code).toBe('SCR-440'));
  it('takes the product sharing the most words', () => expect(matchBinding('Screw 4x40 2 boxes', list)?.item_code).toBe('SCR-440'));
  it('leaves it blank when one line names two products', () => expect(matchBinding('Screws 4x40; wall plugs', list)).toBeNull());
  it('takes a plural line', () => expect(matchBinding('Wall plugs', list)?.item_code).toBe('PLUG-6'));
  it('takes a one-word product named in the line', () => expect(matchBinding('silicone white', list)?.item_code).toBe('SIL'));
  it('leaves it blank on a tie', () => expect(matchBinding('screws', [bind('A', 'Screw black'), bind('B', 'Screw white')])).toBeNull());
  it('leaves it blank when nothing fits', () => expect(matchBinding('lunch', list)).toBeNull());
});

describe('matchProduct', () => {
  const skus = [{ code: 'HW-SCR-440', name: 'Screw 4x40' }, { code: 'PT-EMU-W', name: 'Emulsion paint white 18L' }];
  it('finds the product in the whole list', () => expect(matchProduct('Emulsion paint white 2 pails', skus)?.code).toBe('PT-EMU-W'));
  it('leaves it blank when nothing fits', () => expect(matchProduct('lunch', skus)).toBeNull());
});
