/* A renovation order is a contract from the moment it is confirmed. Pinned here, without a database: what a live order
   must carry for that, that everything missing is said in one answer, and that a draft is asked for none of it. Signing
   itself runs on a throwaway database in scripts/api-checks/renovation-turn-order.mjs. */
import { describe, expect, test } from 'vitest';
import { linesPriceSen, newOrderProblems } from './renovation-new-order';

const terms = (...bps: number[]) => bps.map((pctBp, i) => ({ seq: i + 1, label: `Stage ${i + 1}`, pctBp, description: '', stageCode: null, trigger: 'stage_start' }));
const order = (over: Partial<Parameters<typeof newOrderProblems>[0]> = {}) => ({ projectId: 7, instalments: terms(1000, 9000), items: [{ qty: 1, unitPriceSen: 100_000 }], ...over });
const codes = (o: Parameters<typeof newOrderProblems>[0], live = true) => newOrderProblems(o, live).map((p) => p.code);

describe('what the lines of a form come to', () => {
  test('quantity or measured size times the price, less the discount', () => {
    expect(linesPriceSen([{ qty: 2, unitPriceSen: 5_000 }, { qty: 1, unitPriceSen: 30_000, discountSen: 1_000 }])).toBe(39_000);
    expect(linesPriceSen([{ qty: 1, measure: 20.5, unitPriceSen: 1_000 }])).toBe(20_500);
  });
  test('lines that carry no price at all are not judged', () => {
    expect(linesPriceSen([{ qty: 1 }, null])).toBeNull();
    expect(linesPriceSen(undefined)).toBeNull();
    expect(linesPriceSen([{ qty: 1, unitPriceSen: 0 }])).toBe(0);
  });
});

describe('what a live order needs to be a contract', () => {
  test('a project, payment terms and a price', () => {
    expect(codes(order())).toEqual([]);
    expect(codes(order({ projectId: null, instalments: [], items: [{ qty: 1, unitPriceSen: 0 }] }))).toEqual(['project_required', 'payment_terms_required', 'price_required']);
  });
  test('terms that add up to 100%', () => {
    expect(codes(order({ instalments: terms(5000, 4000) }))).toEqual(['payment_terms_invalid']);
  });
  test('a form that sends no terms at all is an old page: it is told to reload, and nothing else', () => {
    expect(codes(order({ projectId: null, instalments: undefined }))).toEqual(['page_outdated']);
  });
  test('the form leaves a price it does not send to the server', () => {
    expect(codes(order({ items: [{ qty: 1 }] }))).toEqual([]);
  });
});

test('a draft is asked for none of it, only that terms it does have add up', () => {
  expect(codes(order({ projectId: null, instalments: [], items: [] }), false)).toEqual([]);
  expect(codes(order({ projectId: null, instalments: undefined }), false)).toEqual([]);
  expect(codes(order({ instalments: terms(5000) }), false)).toEqual(['payment_terms_invalid']);
});
