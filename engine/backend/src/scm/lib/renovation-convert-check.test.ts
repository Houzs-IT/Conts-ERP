import { describe, expect, it } from 'vitest';
import { convertChecklist, convertProblems, customerProblem, type ConvertFacts } from './renovation-convert-check';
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

  it('reads as one sentence for one gap and as a list for more', () => {
    const terms = { code: 'no_payment_terms', message: 'Add the payment terms.' };
    const phone = { code: 'customer_details_missing', message: 'Add the customer phone.' };
    expect(convertChecklist([terms])).toBe('Add the payment terms.');
    expect(convertChecklist([terms, phone])).toBe('2 things are needed before this quotation can convert:\n- Add the payment terms.\n- Add the customer phone.');
  });
});
