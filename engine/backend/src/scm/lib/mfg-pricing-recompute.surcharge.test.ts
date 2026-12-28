import { describe, it, expect } from 'vitest';
import {
  recomputeFromSnapshot,
  type MfgItemForRecompute,
  type ProductRowLite,
} from './mfg-pricing-recompute';
import type { MaintenanceConfig, SpecialAddonDef } from '../shared/mfg-pricing';

const ADDON_SEN = 5000;

const HYDRAULIC: SpecialAddonDef = {
  code: 'Hydraulic',
  sellingPriceSen: ADDON_SEN,
  costPriceSen: ADDON_SEN,
};

const EMPTY_CONFIG: MaintenanceConfig = {
  divanHeights: [], legHeights: [], totalHeights: [], gaps: [],
  specials: [], sofaLegHeights: [], sofaSpecials: [], sofaSizes: [],
};

const bedframe = (sellPriceSen: number | null): ProductRowLite => ({
  code: 'BF-1', category: 'BEDFRAME',
  base_price_sen: 30000, price1_sen: null, cost_price_sen: 30000,
  seat_height_prices: null, base_model: null, sell_price_sen: sellPriceSen,
});

const sofa: ProductRowLite = {
  code: 'SF-1', category: 'SOFA',
  base_price_sen: 100000, price1_sen: null, cost_price_sen: 100000,
  seat_height_prices: null, base_model: 'MODEL-A', sell_price_sen: null,
};

const SOFA_CELLS = [{ id: 'c1', moduleId: 'A1', x: 0, y: 0, rot: 0 }];
const SOFA_MODULE_PRICES = { A1: 200000 };

const line = (
  itemCode: string, itemGroup: string, variants: Record<string, unknown>, clientSen = 0,
): MfgItemForRecompute => ({ itemCode, itemGroup, qty: 1, unitPriceSen: clientSen, variants });

const runSofa = (specials: string[], trust: boolean | 'including-zero' = false, clientSen = 0) =>
  recomputeFromSnapshot(
    line('SF-1', 'sofa', { cells: SOFA_CELLS, depth: '24', specials }, clientSen),
    sofa, null, EMPTY_CONFIG, [], SOFA_MODULE_PRICES, null, null, null, null,
    [HYDRAULIC], null, null, null, trust,
  );

const runBedframe = (
  specials: string[], sellPriceSen: number | null,
  trust: boolean | 'including-zero' = false, clientSen = 0,
) =>
  recomputeFromSnapshot(
    line('BF-1', 'bedframe', { specials }, clientSen),
    bedframe(sellPriceSen), null, EMPTY_CONFIG, null, null, null, null, null, null,
    [HYDRAULIC], null, null, null, trust,
  );

describe('SOFA: a priced add-on is now CHARGED, not only costed', () => {
  it('a native sofa build with a priced add-on charges exactly the add-on more', () => {
    const without = runSofa([]);
    const withAddon = runSofa(['Hydraulic']);
    expect(withAddon.unit_price_sen - without.unit_price_sen).toBe(ADDON_SEN);
  });

  it('THE DEFECT, stated as a number: the sofa surcharge is no longer 0 in the price', () => {
    const r = runSofa(['Hydraulic']);
    expect(r.special_order_sen).toBe(ADDON_SEN);
    expect(r.unit_price_sen).toBe(200000 + ADDON_SEN);
  });

  it('cost and selling now agree on the SAME surcharge (they disagreed by exactly this)', () => {
    const withoutS = runSofa([]);
    const withS = runSofa(['Hydraulic']);
    const sellingDelta = withS.unit_price_sen - withoutS.unit_price_sen;
    const costDelta = withS.unit_cost_sen - withoutS.unit_cost_sen;
    expect(costDelta).toBe(ADDON_SEN);
    expect(sellingDelta).toBe(costDelta);
  });

  it('an unpriced add-on still moves nothing — the tick alone is free', () => {
    const free: SpecialAddonDef = { code: 'Hydraulic', sellingPriceSen: 0, costPriceSen: 0 };
    const withFree = recomputeFromSnapshot(
      line('SF-1', 'sofa', { cells: SOFA_CELLS, depth: '24', specials: ['Hydraulic'] }),
      sofa, null, EMPTY_CONFIG, [], SOFA_MODULE_PRICES, null, null, null, null,
      [free], null, null, null, false,
    );
    expect(withFree.unit_price_sen).toBe(runSofa([]).unit_price_sen);
    expect(withFree.unit_cost_sen).toBe(runSofa([]).unit_cost_sen);
  });
});

describe('custom_specials is composed in a canonical, per-line-independent order', () => {
  const CANON: SpecialAddonDef[] = [
    { code: 'Backcushion Firmer', sellingPriceSen: 0, costPriceSen: 0 },
    { code: 'Nylon Fabric', sellingPriceSen: 0, costPriceSen: 0 },
    { code: 'Seat Base Fully Cover with no Leg', sellingPriceSen: 0, costPriceSen: 0 },
  ];
  const runWith = (specials: string[]) =>
    recomputeFromSnapshot(
      line('SF-1', 'sofa', { cells: SOFA_CELLS, depth: '24', specials }),
      sofa, null, EMPTY_CONFIG, [], SOFA_MODULE_PRICES, null, null, null, null,
      CANON, null, null, null, false,
    );
  const labels = (r: ReturnType<typeof runWith>) =>
    (r.custom_specials ?? []).map((s) => s.description);

  it('two lines with the same picks in a DIFFERENT order print identically', () => {
    const lineOne = runWith(['Backcushion Firmer', 'Nylon Fabric', 'Seat Base Fully Cover with no Leg']);
    const sibling = runWith(['Seat Base Fully Cover with no Leg', 'Nylon Fabric', 'Backcushion Firmer']);
    expect(labels(lineOne)).toEqual(labels(sibling));
  });

  it('the canonical order is sorted by label', () => {
    const r = runWith(['Seat Base Fully Cover with no Leg', 'Backcushion Firmer', 'Nylon Fabric']);
    expect(labels(r)).toEqual([
      'Backcushion Firmer',
      'Nylon Fabric',
      'Seat Base Fully Cover with no Leg',
    ]);
  });

  it('the free-text extra add-on note trails the sorted picks', () => {
    const r = recomputeFromSnapshot(
      line('SF-1', 'sofa', {
        cells: SOFA_CELLS, depth: '24',
        specials: ['Nylon Fabric', 'Backcushion Firmer'],
        extraAddonNote: 'AAA custom note',
      }),
      sofa, null, EMPTY_CONFIG, [], SOFA_MODULE_PRICES, null, null, null, null,
      CANON, null, null, null, false,
    );
    expect(labels(r)).toEqual(['Backcushion Firmer', 'Nylon Fabric', 'AAA custom note']);
  });
});

describe('sell_price_sen = 0 no longer exempts a line from its own surcharge', () => {
  it('a 0-priced product with a priced add-on charges the add-on', () => {
    expect(runBedframe(['Hydraulic'], 0).unit_price_sen).toBe(ADDON_SEN);
  });

  it('a 0-priced product with NO add-on still charges nothing', () => {
    expect(runBedframe([], 0).unit_price_sen).toBe(0);
  });

  it('a normally-priced catalog line is UNCHANGED (base + surcharge, as before)', () => {
    expect(runBedframe(['Hydraulic'], 30000).unit_price_sen).toBe(30000 + ADDON_SEN);
    expect(runBedframe([], 30000).unit_price_sen).toBe(30000);
  });
});

describe("MIGRATED ('including-zero'): the new charging cannot reach it", () => {
  it('a migrated 0-priced line with a PRICED add-on keeps its stored 0', () => {
    expect(runBedframe(['Hydraulic'], 0, 'including-zero', 0).unit_price_sen).toBe(0);
    expect(runBedframe(['Hydraulic'], 0, false, 0).unit_price_sen).toBe(ADDON_SEN);
  });

  it('a migrated SOFA line with a priced add-on keeps its AutoCount price', () => {
    expect(runSofa(['Hydraulic'], 'including-zero', 149900).unit_price_sen).toBe(149900);
  });

  it('a migrated SOFA sibling carried at 0 stays 0 — the whole-set-on-one-line shape', () => {
    expect(runSofa(['Hydraulic'], 'including-zero', 0).unit_price_sen).toBe(0);
  });

  it('ticking a PRICED add-on changes NOTHING on a migrated line — price or drift', () => {
    const sofaOn = runSofa(['Hydraulic'], 'including-zero', 149900);
    const sofaOff = runSofa([], 'including-zero', 149900);
    expect(sofaOn.unit_price_sen).toBe(sofaOff.unit_price_sen);
    expect(sofaOn.drift).toBe(sofaOff.drift);

    const bfOn = runBedframe(['Hydraulic'], 0, 'including-zero', 0);
    const bfOff = runBedframe([], 0, 'including-zero', 0);
    expect(bfOn.unit_price_sen).toBe(bfOff.unit_price_sen);
    expect(bfOn.drift).toBe(bfOff.drift);
    expect(bfOn.drift).toBe(false);
  });

  it('COST still books the surcharge on a migrated line — only SELLING is frozen', () => {
    const withS = runSofa(['Hydraulic'], 'including-zero', 149900);
    const withoutS = runSofa([], 'including-zero', 149900);
    expect(withS.unit_cost_sen - withoutS.unit_cost_sen).toBe(ADDON_SEN);
  });
});
