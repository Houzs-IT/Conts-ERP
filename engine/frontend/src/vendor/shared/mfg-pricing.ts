export type MfgPricedOption = {
  value:    string;
  /** COST benchmark (commander's mental model: Backend `priceSen` = the
   *  purchase / cost reference, NOT the customer-facing selling surcharge).
   *  Read by `computeMfgLineCost`. NEVER summed into the selling total. */
  priceSen: number;
  costSen?: number;
  /** SELLING surcharge authored by the Sales Director (POS Maintenance,
   *  PR #257). This — not `priceSen` — is what `computeMfgLinePrice` adds to
   *  the customer-facing line total. Unset today everywhere, so variant
   *  surcharges contribute 0 to selling until a director sets a real value
   *  (Commander 2026-05-28: "这些价钱都是 costing，不是卖价"). */
  sellingPriceSen?: number;
  /** Owner spec 2026-06-12 — inactive options are hidden from NEW-entry
   *  pickers only. Cost/selling lookups below intentionally IGNORE this flag
   *  so documents that already carry the value keep resolving. */
  active?: boolean;
};
import type { MaintPoolEntry } from './maintenance-pools';
export type MaintenanceConfig = {
  divanHeights:   MfgPricedOption[];
  legHeights:     MfgPricedOption[];
  totalHeights:   MfgPricedOption[];
  gaps:           MaintPoolEntry[];
  specials:       MfgPricedOption[];
  sofaLegHeights: MfgPricedOption[];
  sofaSpecials:   MfgPricedOption[];
  sofaSizes:      MaintPoolEntry[];
};

export type MfgFabricTier = 'PRICE_1' | 'PRICE_2' | 'PRICE_3';

/** Per-(height, tier) sofa price entry. Legacy rows without `tier` are
 *  treated as PRICE_2 (HOOKKA's historic default).
 *  `priceSen` = COST (read by computeMfgLineCost; NEVER the buyer price).
 *  `sellingPriceSen` = the buyer (SELLING) price the POS Master-Admin grid
 *  authors (decision 6).
 *  Both are optional so an entry can be cost-only (Backend), selling-only (a POS
 *  grid price for a slot Backend hasn't costed), or both. resolveSeatHeightSen
 *  skips entries with no `priceSen` (never fabricates a 0 cost from a selling-only
 *  row); resolveSeatHeightSelling skips entries with no `sellingPriceSen`. */
export type MfgSeatHeightPrice = {
  height: string;
  priceSen?: number;
  tier?: MfgFabricTier;
  sellingPriceSen?: number;
};

export type MfgPricingProduct = {
  category: 'BEDFRAME' | 'SOFA' | 'MATTRESS' | 'ACCESSORY' | 'SERVICE';
  basePriceSen: number | null;
  price1Sen?: number | null;
  seatHeightPrices?: MfgSeatHeightPrice[] | null;
  seatHeightCosts?: MfgSeatHeightPrice[] | null;
  costPriceSen?: number | null;
  cost1Sen?: number | null;
};

export type MfgPricingFabric = {
  tier: MfgFabricTier | null;
  surchargeSen?: number;
  costAddSen?: number;
};

export type MfgPricingInput = {
  product:        MfgPricingProduct;
  fabric?:        MfgPricingFabric | null;
  qty:            number;
  divanHeight?:   string | null;
  legHeight?:     string | null;
  totalHeight?:   string | null;
  specials?:      string[];
  seatSize?:      string | null;
  sofaLegHeight?: string | null;
};

export type MfgPricingBreakdown = {
  basePriceSen:               number;
  divanSurchargeSen:          number;
  legSurchargeSen:            number;
  totalHeightSurchargeSen:    number;
  specialsSurchargeSen:       number;
  fabricSurchargeSen:         number;
  unitPriceSen:               number;
  lineTotalSen:               number;
  source: 'PRICE_1' | 'PRICE_2' | 'BASE_ONLY';
};

const sum = (...n: number[]): number => n.reduce((a, b) => a + b, 0);

/* ─── Typographic quotes ──────────────────────────────────────────────────
   THE INCH MARK IS TYPED THREE DIFFERENT WAYS AND THEY ARE DIFFERENT STRINGS.
   Every pool value here is compared with `===`, so `18"` (U+0022) and `18“`
   (U+201C, what a phone keyboard or a paste from Word produces) are simply two
   unrelated keys. Measured on prod 2026-08-17: 2990's live totalHeights pool
   carries `17“`, `19“`, `25”` and `27“` alongside straight-quoted `18"` and
   `26"`, and one document line stores its gap as `12“`. A line whose spelling
   does not match the pool's silently prices the surcharge at 0 — the same
   failure mode as the missing `totalHeight` argument, arriving by a different
   road.

   NORMALISATION IS A FALLBACK, NEVER A REPLACEMENT, and that ordering is the
   whole safety argument. An exact hit is always preferred, so no line that
   already matches can be re-priced by this change — including the pools that
   carry the SAME height twice under different spellings and DIFFERENT prices
   (supplier 07204b99 has `19“` at both RM40 and RM120). Only a value that
   matches nothing today — and therefore prices at 0 today — can start matching.

   Deliberately narrow: quote characters only. No trim, no case folding. Those
   would be a second, unrelated behaviour change hiding inside a typography fix,
   and this same string family also composes `variant_key`, which is the
   inventory bucket identity. */
const QUOTE_MAP: Record<string, string> = {
  '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"', 'ʺ': '"',
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", 'ʹ': "'",
};
export const normaliseTypographicQuotes = (s: string): string =>
  s.replace(/[‘’‚‛“”„‟′″ʹʺ]/g, (c) => QUOTE_MAP[c] ?? c);

const findOption = (
  pool: MfgPricedOption[],
  value: string,
): MfgPricedOption | undefined => {
  const exact = pool.find((o) => o.value === value);
  if (exact) return exact;
  const wanted = normaliseTypographicQuotes(value);
  return pool.find((o) => normaliseTypographicQuotes(o.value) === wanted);
};

const lookupCost = (
  pool: MfgPricedOption[] | undefined,
  value: string | null | undefined,
): number => {
  if (!pool || !value) return 0;
  const hit = findOption(pool, value);
  if (!hit) return 0;
  return hit.priceSen ?? hit.costSen ?? 0;
};

const lookupSelling = (
  pool: MfgPricedOption[] | undefined,
  value: string | null | undefined,
): number => {
  if (!pool || !value) return 0;
  const hit = findOption(pool, value);
  return hit?.sellingPriceSen ?? 0;
};

const sumSpecialsSelling = (
  pool: MfgPricedOption[] | undefined,
  picks: string[] | undefined,
): number => {
  if (!pool || !picks || picks.length === 0) return 0;
  let total = 0;
  for (const p of picks) {
    const hit = findOption(pool, p);
    if (hit) total += hit.sellingPriceSen ?? 0;
  }
  return total;
};

const sumSpecialsCost = (
  pool: MfgPricedOption[] | undefined,
  picks: string[] | undefined,
): number => {
  if (!pool || !picks || picks.length === 0) return 0;
  let total = 0;
  for (const p of picks) {
    const hit = findOption(pool, p);
    if (hit) total += hit.priceSen ?? hit.costSen ?? 0;
  }
  return total;
};

/* ─── Special Add-ons (migration 0134) — shared pool builder ──────────────
 * The POS configurator price preview AND the server recompute both build the
 * per-SO-line specials pool from the special_addons table via the SAME pure
 * function below, so client and server always agree (no drift). The existing
 * computeMfgLinePrice/Cost engine is UNCHANGED — it reads maintenanceConfig
 * .specials / .sofaSpecials as before; callers just pass a pool built here
 * (each entry's sellingPriceSen already bakes in base + chosen-choice extras). */
export type SpecialAddonChoiceDef = { label: string; extraSen: number };
export type SpecialAddonGroupDef = { label: string; required?: boolean; choices: SpecialAddonChoiceDef[] };
export type SpecialAddonDef = {
  code: string;
  sellingPriceSen: number;
  costPriceSen?: number;
  optionGroups?: SpecialAddonGroupDef[];
};

export function buildSpecialsPoolFromAddons(
  defs: SpecialAddonDef[] | null | undefined,
  picks: string[] | null | undefined,
  choices: Record<string, string[]> | null | undefined,
): MfgPricedOption[] {
  if (!picks || picks.length === 0) return [];
  const byCode = new Map((defs ?? []).map((d) => [d.code, d]));
  return picks.map((code) => {
    const def = byCode.get(code);
    if (!def) return { value: code, priceSen: 0, sellingPriceSen: 0 };
    let selling = def.sellingPriceSen;
    for (const label of choices?.[code] ?? []) {
      for (const g of def.optionGroups ?? []) {
        const hit = g.choices.find((c) => c.label === label);
        if (hit) { selling += hit.extraSen; break; }
      }
    }
    return { value: code, priceSen: def.costPriceSen ?? 0, sellingPriceSen: selling };
  });
}

export function specialAddonsSurchargeSen(
  defs: SpecialAddonDef[] | null | undefined,
  picks: string[] | null | undefined,
  choices: Record<string, string[]> | null | undefined,
): number {
  return buildSpecialsPoolFromAddons(defs, picks, choices)
    .reduce((acc, o) => acc + (o.sellingPriceSen ?? 0), 0);
}

export const resolveSeatHeightSen = (
  rows: MfgSeatHeightPrice[] | null | undefined,
  size: string | null | undefined,
  tier: MfgFabricTier | null | undefined,
): { priceSen: number; matchedTier: MfgFabricTier } | null => {
  if (!rows || rows.length === 0 || !size) return null;
  const wantTier: MfgFabricTier = tier ?? 'PRICE_2';
  const normalize = (t: MfgFabricTier | undefined): MfgFabricTier => t ?? 'PRICE_2';
  // Only consider rows that actually carry a cost. A selling-only row (priceSen
  // unset, sellingPriceSen set by the POS grid) must NOT be read as a 0 cost —
  // skipping it lets cost fall through to basePriceSen, identical to no-entry.
  const costed = (r: MfgSeatHeightPrice): r is MfgSeatHeightPrice & { priceSen: number } =>
    r.priceSen != null;
  const exact = rows.find((r) => r.height === size && normalize(r.tier) === wantTier && costed(r));
  if (exact) return { priceSen: exact.priceSen!, matchedTier: wantTier };
  const fallback = rows.find((r) => r.height === size && normalize(r.tier) === 'PRICE_2' && costed(r));
  if (fallback) return { priceSen: fallback.priceSen!, matchedTier: 'PRICE_2' };
  const any = rows.find((r) => r.height === size && costed(r));
  return any ? { priceSen: any.priceSen!, matchedTier: normalize(any.tier) } : null;
};

/** SELLING-side sibling of resolveSeatHeightSen. Reads `.sellingPriceSen` for
 *  the picked (size, tier) with an exact→PRICE_2-default fallback, SKIPPING any
 *  row whose `sellingPriceSen` is null/undefined. Returns null (caller falls
 *  through to the flat module sell_price_sen) when no priced selling row matches
 *  the picked tier OR the PRICE_2 default.
 *
 *  Deliberately NO blind any-tier fallback (unlike the cost resolver): the
 *  buyer must never be silently charged a DIFFERENT fabric tier's selling price
 *  (honest-pricing brand promise). A want with no exact and no PRICE_2-default
 *  selling row resolves to null, not to "whatever tier happens to be priced".
 *  Never leaks `priceSen`/cost into the buyer price. */
export const resolveSeatHeightSelling = (
  rows: MfgSeatHeightPrice[] | null | undefined,
  size: string | null | undefined,
  tier: MfgFabricTier | null | undefined,
): { sellingPriceSen: number; matchedTier: MfgFabricTier } | null => {
  if (!rows || rows.length === 0 || !size) return null;
  const wantTier: MfgFabricTier = tier ?? 'PRICE_2';
  const normalize = (t: MfgFabricTier | undefined): MfgFabricTier => t ?? 'PRICE_2';
  const priced = (r: MfgSeatHeightPrice): r is MfgSeatHeightPrice & { sellingPriceSen: number } =>
    r.sellingPriceSen != null;
  const exact = rows.find((r) => r.height === size && normalize(r.tier) === wantTier && priced(r));
  if (exact) return { sellingPriceSen: exact.sellingPriceSen!, matchedTier: wantTier };
  const fallback = rows.find((r) => r.height === size && normalize(r.tier) === 'PRICE_2' && priced(r));
  if (fallback) return { sellingPriceSen: fallback.sellingPriceSen!, matchedTier: 'PRICE_2' };
  return null;
};

export function computeMfgLinePrice(
  input: MfgPricingInput,
  maintenanceConfig: MaintenanceConfig | null,
): MfgPricingBreakdown {
  const { product, fabric, qty } = input;
  const tier: MfgFabricTier | null = fabric?.tier ?? null;
  const fabricSurchargeSen = Math.max(0, fabric?.surchargeSen ?? 0);

  // ── BASE PRICE (SELLING) ─────────────────────────────────────────────
  // Commander 2026-05-29 (system-wide): the product price tables
  // (`basePriceSen` / `price1Sen` / `seatHeightPrices[].priceSen`) represent
  // COST (what suppliers charge us), NOT the customer-facing selling price.
  // So the SELLING base must NEVER auto-populate from those fields — it is
  // operator-authored on the SO line and defaults to 0. We deliberately do
  // NOT read product.basePriceSen / price1Sen / seatHeightPrices here.
  //
  // The COST side (`computeMfgLineCost` below) is UNCHANGED — it still reads
  // those product price fields as the cost base, so unit_cost_sen /
  // line_margin_sen keep working exactly as before.
  //
  // `source` still labels the tier the SELLING surcharges would resolve under
  // (sofa seat row / bedframe price tier) so the breakdown shape is preserved.
  const basePriceSen = 0;
  let source: MfgPricingBreakdown['source'] = 'BASE_ONLY';

  if (product.category === 'SOFA') {
    const seat = resolveSeatHeightSen(product.seatHeightPrices, input.seatSize, tier);
    source = seat != null
      ? (seat.matchedTier === 'PRICE_1' ? 'PRICE_1' : 'PRICE_2')
      : (tier === 'PRICE_1' && product.price1Sen != null && product.price1Sen > 0 ? 'PRICE_1' : 'PRICE_2');
  } else if (product.category === 'BEDFRAME') {
    source = tier === 'PRICE_1' && product.price1Sen != null && product.price1Sen > 0 ? 'PRICE_1' : 'PRICE_2';
  } else {
    source = 'BASE_ONLY';
  }

  let divanSurchargeSen       = 0;
  let legSurchargeSen         = 0;
  let totalHeightSurchargeSen = 0;
  let specialsSurchargeSen    = 0;

  if (maintenanceConfig && product.category === 'BEDFRAME') {
    divanSurchargeSen       = lookupSelling(maintenanceConfig.divanHeights, input.divanHeight);
    legSurchargeSen         = lookupSelling(maintenanceConfig.legHeights, input.legHeight);
    totalHeightSurchargeSen = lookupSelling(maintenanceConfig.totalHeights, input.totalHeight);
    specialsSurchargeSen    = sumSpecialsSelling(maintenanceConfig.specials, input.specials);
  } else if (maintenanceConfig && product.category === 'SOFA') {
    legSurchargeSen      = lookupSelling(maintenanceConfig.sofaLegHeights, input.sofaLegHeight ?? input.legHeight);
    specialsSurchargeSen = sumSpecialsSelling(maintenanceConfig.sofaSpecials, input.specials);
  } else if (maintenanceConfig && product.category === 'MATTRESS') {
    specialsSurchargeSen = sumSpecialsSelling(maintenanceConfig.specials, input.specials);
  }

  const unitPriceSen = sum(
    basePriceSen,
    divanSurchargeSen,
    legSurchargeSen,
    totalHeightSurchargeSen,
    specialsSurchargeSen,
    fabricSurchargeSen,
  );

  const safeQty   = Math.max(0, Math.floor(qty));
  const lineTotal = unitPriceSen * safeQty;

  return {
    basePriceSen,
    divanSurchargeSen,
    legSurchargeSen,
    totalHeightSurchargeSen,
    specialsSurchargeSen,
    fabricSurchargeSen,
    unitPriceSen,
    lineTotalSen: lineTotal,
    source,
  };
}

export function computeMfgLineCost(
  input: MfgPricingInput,
  maintenanceConfig: MaintenanceConfig | null,
): MfgPricingBreakdown {
  const { product, fabric, qty } = input;
  const tier: MfgFabricTier | null = fabric?.tier ?? null;
  const fabricAddSen = Math.max(0, fabric?.costAddSen ?? fabric?.surchargeSen ?? 0);

  let baseCostSen = 0;
  let source: MfgPricingBreakdown['source'] = 'BASE_ONLY';

  if (product.category === 'SOFA') {
    const seat = resolveSeatHeightSen(product.seatHeightPrices, input.seatSize, tier)
      ?? resolveSeatHeightSen(product.seatHeightCosts ?? null, input.seatSize, tier);
    if (seat != null) {
      baseCostSen = seat.priceSen;
      source = seat.matchedTier === 'PRICE_1' ? 'PRICE_1' : 'PRICE_2';
    } else if (tier === 'PRICE_1' && product.price1Sen != null && product.price1Sen > 0) {
      baseCostSen = product.price1Sen;
      source = 'PRICE_1';
    } else {
      baseCostSen = product.basePriceSen ?? product.costPriceSen ?? 0;
      source = 'PRICE_2';
    }
  } else if (product.category === 'BEDFRAME') {
    if (tier === 'PRICE_1' && product.price1Sen != null && product.price1Sen > 0) {
      baseCostSen = product.price1Sen;
      source = 'PRICE_1';
    } else {
      baseCostSen = product.basePriceSen ?? product.costPriceSen ?? 0;
      source = 'PRICE_2';
    }
  } else {
    baseCostSen = product.basePriceSen ?? product.costPriceSen ?? 0;
    source = 'BASE_ONLY';
  }

  let divanSurchargeSen       = 0;
  let legSurchargeSen         = 0;
  let totalHeightSurchargeSen = 0;
  let specialsSurchargeSen    = 0;

  if (maintenanceConfig && product.category === 'BEDFRAME') {
    divanSurchargeSen       = lookupCost(maintenanceConfig.divanHeights, input.divanHeight);
    legSurchargeSen         = lookupCost(maintenanceConfig.legHeights, input.legHeight);
    totalHeightSurchargeSen = lookupCost(maintenanceConfig.totalHeights, input.totalHeight);
    specialsSurchargeSen    = sumSpecialsCost(maintenanceConfig.specials, input.specials);
  } else if (maintenanceConfig && product.category === 'SOFA') {
    legSurchargeSen      = lookupCost(maintenanceConfig.sofaLegHeights, input.sofaLegHeight ?? input.legHeight);
    specialsSurchargeSen = sumSpecialsCost(maintenanceConfig.sofaSpecials, input.specials);
  } else if (maintenanceConfig && product.category === 'MATTRESS') {
    specialsSurchargeSen = sumSpecialsCost(maintenanceConfig.specials, input.specials);
  }

  const unitCostSen = sum(
    baseCostSen,
    divanSurchargeSen,
    legSurchargeSen,
    totalHeightSurchargeSen,
    specialsSurchargeSen,
    fabricAddSen,
  );
  const safeQty   = Math.max(0, Math.floor(qty));
  const lineTotal = unitCostSen * safeQty;

  return {
    basePriceSen: baseCostSen,
    divanSurchargeSen,
    legSurchargeSen,
    totalHeightSurchargeSen,
    specialsSurchargeSen,
    fabricSurchargeSen: fabricAddSen,
    unitPriceSen: unitCostSen,
    lineTotalSen: lineTotal,
    source,
  };
}

export type PoPriceMatrix = Record<string, unknown> | null;

const asSen = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

export function computeMfgPoUnitCost(
  input: {
    category: 'BEDFRAME' | 'SOFA' | 'MATTRESS' | 'ACCESSORY' | 'SERVICE';
    priceMatrix: PoPriceMatrix;
    unitPriceSen: number;
    fabricTier?: MfgFabricTier | null;
    qty?: number;
    seatSize?: string | null;
    divanHeight?: string | null;
    legHeight?: string | null;
    totalHeight?: string | null;
    sofaLegHeight?: string | null;
    specials?: string[];
  },
  maintenanceConfig: MaintenanceConfig | null,
): MfgPricingBreakdown {
  const matrix =
    input.priceMatrix && typeof input.priceMatrix === 'object'
      ? (input.priceMatrix as Record<string, unknown>)
      : null;

  let product: MfgPricingProduct;

  if (input.category === 'BEDFRAME') {
    const p2 = matrix ? asSen(matrix.P2) : null;
    const p1 = matrix ? asSen(matrix.P1) : null;
    product = {
      category:     'BEDFRAME',
      basePriceSen: p2 ?? (p1 == null ? input.unitPriceSen : null),
      price1Sen:    p1,
    };
  } else if (input.category === 'SOFA') {
    const seatHeightPrices: MfgSeatHeightPrice[] = [];
    if (matrix) {
      for (const [size, raw] of Object.entries(matrix)) {
        if (!raw || typeof raw !== 'object') continue;
        const cell = raw as Record<string, unknown>;
        const p2 = asSen(cell.P2);
        const p1 = asSen(cell.P1);
        const p3 = asSen(cell.P3);
        if (p2 != null) seatHeightPrices.push({ height: size, tier: 'PRICE_2', priceSen: p2 });
        if (p1 != null) seatHeightPrices.push({ height: size, tier: 'PRICE_1', priceSen: p1 });
        if (p3 != null) seatHeightPrices.push({ height: size, tier: 'PRICE_3', priceSen: p3 });
      }
    }
    product = {
      category:     'SOFA',
      basePriceSen: input.unitPriceSen,
      seatHeightPrices: seatHeightPrices.length > 0 ? seatHeightPrices : null,
    };
  } else {
    product = { category: input.category, basePriceSen: input.unitPriceSen };
  }

  return computeMfgLineCost(
    {
      product,
      fabric:        { tier: input.fabricTier ?? null },
      qty:           input.qty ?? 1,
      seatSize:      input.seatSize ?? null,
      divanHeight:   input.divanHeight ?? null,
      legHeight:     input.legHeight ?? null,
      totalHeight:   input.totalHeight ?? null,
      sofaLegHeight: input.sofaLegHeight ?? null,
      specials:      input.specials,
    },
    maintenanceConfig,
  );
}

export const mfgPricingDriftExceeds = (
  clientUnitPriceSen: number,
  serverUnitPriceSen: number,
): boolean => {
  if (serverUnitPriceSen <= 0) return clientUnitPriceSen !== 0;
  const drift = Math.abs(clientUnitPriceSen - serverUnitPriceSen) / serverUnitPriceSen;
  return drift > 0.005;
};
