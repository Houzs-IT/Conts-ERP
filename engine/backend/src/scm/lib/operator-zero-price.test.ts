import { describe, expect, test } from 'vitest';
import { recomputeFromSnapshot, type TrustSelling } from './mfg-pricing-recompute';

const run = (trust: TrustSelling, clientUnitSen: number) =>
  recomputeFromSnapshot(
    { itemCode: 'X-1', itemGroup: 'others', qty: 1, unitPriceSen: clientUnitSen, variants: {} } as never,
    { code: 'X-1', category: 'OTHERS', sell_price_sen: 299_000 } as never,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    trust,
  );

describe("trust mode 'operator-zero'", () => {
  test('a flagless 0 still takes the catalogue fill — unchanged for every other caller', () => {
    expect(run(true, 0).unit_price_sen).toBe(299_000);
    expect(run(false, 0).unit_price_sen).toBe(299_000);
  });

  test("an operator-typed 0 survives", () => {
    expect(run('operator-zero', 0).unit_price_sen).toBe(0);
  });

  test('the mode changes nothing for a priced line — plain trust already covered that', () => {
    expect(run('operator-zero', 200_000).unit_price_sen).toBe(200_000);
    expect(run(true, 200_000).unit_price_sen).toBe(200_000);
  });

  test('no trust still re-prices a non-zero client figure to the catalogue', () => {
    expect(run(false, 200_000).unit_price_sen).toBe(299_000);
  });
});
