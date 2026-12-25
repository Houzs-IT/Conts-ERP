import { describe, expect, it } from 'vitest';
import { addressProblem, convertChecklist, convertProblems, customerProblem, unitProblem, type ConvertFacts } from './renovation-convert-check';
import type { RenoDb } from './renovation-db';

const dbWith = ({ hasControl = true, hasAdvance = true } = {}): RenoDb => ({
  q: async (sql: string) => {
    if (sql.includes('acc_debtor_control_map')) return hasControl ? [{}] : [];
    return hasAdvance ? [{ account_code: '480-0000', account_type: 'LIABILITY', section: null, is_active: true }] : [];
  },
} as unknown as RenoDb);

const ready: ConvertFacts = {
  instalmentCount: 1, pricedLines: [{ itemCode: 'RN-SERVICE', description: 'Hacking' }], catalogCodes: new Set(['RN-SERVICE']), orderKind: 'RENOVATION',
};

describe('what a quotation needs before it converts', () => {
  it('needs nothing when it is complete', async () => {
    expect(await convertProblems(dbWith(), 1, ready)).toEqual([]);
    expect(customerProblem('Ada', '+60123456789')).toBeNull();
  });

  it('lists every gap at once, naming the items', async () => {
    const problems = await convertProblems(dbWith({ hasControl: false, hasAdvance: false }), 1, {
      ...ready, instalmentCount: 0, pricedLines: [{ itemCode: null, description: 'Hacking' }, { itemCode: 'OLD-1', description: 'Wiring' }],
    });
    expect(problems.map((problem) => problem.code)).toEqual(['no_payment_terms', 'lines_without_sku', 'unknown_products', 'no_customer_control', 'no_advance_parent']);
    expect(problems[1].message).toContain('Hacking');
    expect(problems[2].message).toContain('OLD-1');
  });

  it('names only the customer details that are missing', () => {
    expect(customerProblem('', '')?.message).toBe('Add the customer name and phone.');
    expect(customerProblem('Ada', '')?.message).toBe('Add the customer phone.');
    expect(customerProblem('', '+60123456789')?.message).toBe('Add the customer name.');
  });

  it('needs a unit', () => {
    expect(unitProblem('B-8-2')).toBeNull();
    expect(unitProblem(' ')?.message).toBe('Add the unit.');
  });

  it('names only the delivery address parts that are missing', () => {
    const full = { address1: 'A-17-20', address2: 'Jalan Jelatek', state: 'Selangor', city: 'Ampang', postcode: '68000', country: '' };
    expect(addressProblem(full)).toBeNull();
    expect(addressProblem({ ...full, address2: ' ', city: '' })?.message).toBe('Add the delivery address: address line 2, city.');
    expect(addressProblem({ address1: '', address2: '', state: '', city: '', postcode: '', country: 'Malaysia' })?.message)
      .toBe('Add the delivery address: address line 1, address line 2, state, city, postcode.');
  });

  it('reads as one sentence for one gap and as a list for more', () => {
    const terms = { code: 'no_payment_terms', message: 'Add the payment terms.' };
    const phone = { code: 'customer_details_missing', message: 'Add the customer phone.' };
    expect(convertChecklist([terms])).toBe('Add the payment terms.');
    expect(convertChecklist([terms, phone])).toBe('2 things are needed before this quotation can convert:\n- Add the payment terms.\n- Add the customer phone.');
  });
});
