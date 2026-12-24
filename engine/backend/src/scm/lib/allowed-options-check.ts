// ----------------------------------------------------------------------------
// allowed-options-check — server-side enforcement of per-Model variant chips.
//
// PR #216 (Commander 2026-05-27 follow-up to the pricing-engine PR #205):
// allowedCompartments / allowedSeatSizes / allowedDivanHeights / etc.
// used to gate the UI only — commander could still hand-craft a POST that
// dropped a 2C(LHF) variant onto a Model that explicitly allowed only
// 1A(LHF) + 2A(LHF). The pricing engine would happily price it; the SO
// would persist; nobody complained until the production floor pushed back
// "this Model can't actually be built in 2C". Enforce here so the API is
// the source of truth, matching the "server-side pricing recompute"
// non-negotiable in 2990s-readonly/CLAUDE.md.
//
// Rule: empty / null `allowed_options.<key>` = NO restriction (pre-PR #50
// rows simply never set the pool — must keep working). A non-empty array
// means "only these values are accepted on a line item under this Model".
// Variants the line didn't send are ignored (only what the line sends is
// validated — the UI may legitimately omit divanHeight on a sofa SO line).
//
// Pure projection of (allowed_options × product × line.variants) → ok | err.
// No DB calls — caller pre-loads the model row via `loadModelForCode` so
// tests can hit this without Supabase. ----------------------------------------

import { normalizeCompartmentCode } from '../shared/sofa-build';
import { normaliseTypographicQuotes } from '../shared/mfg-pricing';
import { fabricAllowedByPool } from '../shared/fabric-pool';
import { isDivanOnly } from '../shared/so-variant-rule';
import { pgrestIn } from './pgrest-in-list';

export type AllowedOptionsLite = {
  sizes?:                 string[] | null;
  compartments?:          string[] | null;
  divan_heights?:         string[] | null;
  total_heights?:         string[] | null;
  gaps?:                  string[] | null;
  leg_heights?:           string[] | null;
  specials?:              string[] | null;
  fabrics?:               string[] | null;
};

export type ProductForCheck = {
  code:        string;
  category:    string;
  sub_category?: string | null;
  model_id:    string | null;
  size_code:   string | null;
  base_model?: string | null;
};

export type ModelForCheck = {
  id:              string;
  allowed_options: AllowedOptionsLite | null;
};

export type VariantsLite = {
  divanHeight?:   string | null;
  legHeight?:     string | null;
  totalHeight?:   string | null;
  gap?:           string | null;
  seatHeight?:    string | null;
  sofaLegHeight?: string | null;
  cells?:         Array<{ moduleId?: string | null } | unknown> | null;
  specials?:      string[] | string | null;
  special?:       string[] | string | null;
  fabricCode?:    string | null;
  colourId?:      string | null;
  fabricId?:      string | null;
} | null | undefined;

export type AllowedCheckErrorPart = { field: string; value: string };

export type AllowedCheckError = {
  error:   'variant_not_allowed';
  field:   string;
  value:   string;
  allowed: string[];
  derivedFrom?: AllowedCheckErrorPart[];
};

const hasRestriction = (pool: string[] | null | undefined): pool is string[] => {
  return Array.isArray(pool) && pool.length > 0;
};

const foldForPool = (s: string): string => normaliseTypographicQuotes(s).trim();
const inPool = (pool: string[], value: string): boolean => {
  if (pool.includes(value)) return true;
  const wanted = foldForPool(value);
  return pool.some((p) => foldForPool(p) === wanted);
};

const isZeroLeg = (s: string): boolean => {
  const f = foldForPool(s).toLowerCase().replace(/\s+/g, '');
  return f === 'noleg' || /^0(?:\.0+)?"?$/.test(f);
};
const legInPool = (pool: string[], value: string): boolean =>
  inPool(pool, value) || (isZeroLeg(value) && pool.some(isZeroLeg));

const toSpecialsArray = (s: string[] | string | null | undefined): string[] => {
  if (!s) return [];
  if (Array.isArray(s)) return s.map((x) => String(x).trim()).filter(Boolean);
  return [String(s).trim()].filter(Boolean);
};

export function checkAllowedOptions(
  product:  ProductForCheck | null,
  model:    ModelForCheck   | null,
  variants: VariantsLite,
): AllowedCheckError | null {
  if (!product || !product.model_id) return null;
  if (!model) return null;
  const opts = model.allowed_options ?? {};

  if (
    (product.category === 'BEDFRAME' || product.category === 'MATTRESS')
    && product.size_code
    && hasRestriction(opts.sizes)
    && !inPool(opts.sizes, product.size_code)
  ) {
    return {
      error: 'variant_not_allowed',
      field: 'size_code',
      value: product.size_code,
      allowed: opts.sizes,
    };
  }

  if (product.category === 'SOFA' && hasRestriction(opts.compartments)) {
    const cells = Array.isArray((variants ?? {})?.cells) ? (variants ?? {})!.cells! : null;
    if (cells && cells.length > 0) {
      for (const raw of cells) {
        const moduleId = raw && typeof raw === 'object'
          ? String((raw as Record<string, unknown>).moduleId ?? '').trim()
          : '';
        if (!moduleId) continue;
        const code = normalizeCompartmentCode(moduleId);
        if (code && !inPool(opts.compartments, code)) {
          return {
            error: 'variant_not_allowed',
            field: 'compartment',
            value: code,
            allowed: opts.compartments,
          };
        }
      }
    } else {
      const base = (product.base_model ?? '').trim();
      const dashAt = base && product.code.toUpperCase().startsWith(`${base.toUpperCase()}-`)
        ? base.length
        : product.code.indexOf('-');
      const compartment = dashAt > 0 ? product.code.slice(dashAt + 1).trim() : '';
      if (compartment && !inPool(opts.compartments, compartment)) {
        return {
          error: 'variant_not_allowed',
          field: 'compartment',
          value: compartment,
          allowed: opts.compartments,
        };
      }
    }
  }

  const v = variants ?? {};

  if (v.divanHeight && hasRestriction(opts.divan_heights)
      && !inPool(opts.divan_heights, v.divanHeight)) {
    return {
      error: 'variant_not_allowed',
      field: 'divan_height',
      value: v.divanHeight,
      allowed: opts.divan_heights,
    };
  }

  if (v.totalHeight && hasRestriction(opts.total_heights)
      && !isDivanOnly(product.code)
      && !inPool(opts.total_heights, v.totalHeight)) {
    return {
      error: 'variant_not_allowed',
      field: 'total_height',
      value: v.totalHeight,
      allowed: opts.total_heights,
      derivedFrom: [
        { field: 'divan_height', value: v.divanHeight ?? '' },
        { field: 'leg_height',   value: v.legHeight ?? v.sofaLegHeight ?? '' },
        { field: 'gap',          value: v.gap ?? '' },
      ],
    };
  }

  if (v.gap && hasRestriction(opts.gaps)
      && !inPool(opts.gaps, v.gap)) {
    return {
      error: 'variant_not_allowed',
      field: 'gap',
      value: v.gap,
      allowed: opts.gaps,
    };
  }

  const legPick = v.legHeight ?? v.sofaLegHeight ?? null;
  if (legPick && hasRestriction(opts.leg_heights)
      && !legInPool(opts.leg_heights, legPick)) {
    return {
      error: 'variant_not_allowed',
      field: 'leg_height',
      value: legPick,
      allowed: opts.leg_heights,
    };
  }

  if (product.category === 'SOFA' && v.seatHeight && hasRestriction(opts.sizes)
      && !inPool(opts.sizes, v.seatHeight)) {
    return {
      error: 'variant_not_allowed',
      field: 'seat_size',
      value: v.seatHeight,
      allowed: opts.sizes,
    };
  }

  if (hasRestriction(opts.specials)) {
    const allowedTrimmed = opts.specials.map((s) => String(s).trim());
    const picks = toSpecialsArray(v.specials ?? v.special);
    for (const p of picks) {
      if (!inPool(allowedTrimmed, p)) {
        return {
          error: 'variant_not_allowed',
          field: 'specials',
          value: p,
          allowed: opts.specials,
        };
      }
    }
  }

  const fabricPick = v.fabricCode ?? v.colourId ?? null;
  const fabricSeries = v.fabricId ?? null;
  if (fabricPick && hasRestriction(opts.fabrics) && !fabricAllowedByPool(opts.fabrics, fabricPick, fabricSeries)) {
    return {
      error: 'variant_not_allowed',
      field: 'fabric',
      value: fabricPick,
      allowed: opts.fabrics,
    };
  }

  return null;
}

export type ProductAndModelPair = { product: ProductForCheck | null; model: ModelForCheck | null };

export type ProductAndModel = ProductAndModelPair & { lookupError: string | null };

/*  `code` is NOT unique — both companies keep their own SKU master and 17 codes
 *  collided on production 2026-08-01. Unscoped, the `.maybeSingle()` below
 *  ERRORS on a duplicated code (PGRST116). That error is now RETURNED as
 *  `lookupError` (2026-08-13 swallowed-error sweep); it used to be discarded,
 *  and the resulting `product = null` read to this gate as "allowed" — it
 *  stopped checking rather than stopping the line, so the exact case the
 *  company scope was added to fix wrote a line with an unvalidated variant. A
 *  failed read must never read as an absence when the absence is what
 *  authorises the write: callers refuse on `lookupError` instead of proceeding.
 *  Callers pass `activeCompanyId(c)`; null/undefined degrades to no predicate,
 *  as everywhere else. */
export async function loadProductAndModel(
  sb:        any,
  itemCode:  string | null | undefined,
  companyId: number | null | undefined,
): Promise<ProductAndModel> {
  const code = (itemCode ?? '').trim();
  if (!code) return { product: null, model: null, lookupError: null };

  let pq = sb
    .from('mfg_products')
    .select('code, category, sub_category, model_id, size_code, base_model')
    .eq('code', code);
  if (companyId != null) pq = pq.eq('company_id', companyId);
  const { data: productRow, error: pErr } = await pq.maybeSingle();
  if (pErr) return { product: null, model: null, lookupError: `mfg_products: ${pErr.message}` };
  const product = (productRow ?? null) as ProductForCheck | null;
  if (!product || !product.model_id) return { product, model: null, lookupError: null };

  const { data: modelRow, error: mErr } = await sb
    .from('product_models')
    .select('id, allowed_options')
    .eq('id', product.model_id)
    .maybeSingle();
  if (mErr) return { product, model: null, lookupError: `product_models: ${mErr.message}` };
  const model = (modelRow ?? null) as ModelForCheck | null;
  return { product, model, lookupError: null };
}

export async function loadProductsAndModels(
  sb:        any,
  itemCodes: Array<string | null | undefined>,
  companyId: number | null | undefined,
): Promise<{ byCode: Map<string, ProductAndModelPair>; lookupError: string | null }> {
  const out = new Map<string, ProductAndModelPair>();
  const codes = Array.from(new Set(itemCodes.map((c) => (c ?? '').trim()).filter(Boolean)));
  if (codes.length === 0) return { byCode: out, lookupError: null };

  let pq = pgrestIn(sb
    .from('mfg_products')
    .select('code, category, sub_category, model_id, size_code, base_model'), 'code', codes);
  if (companyId != null) pq = pq.eq('company_id', companyId);
  const { data: productRows, error: pErr } = await pq;
  if (pErr) return { byCode: out, lookupError: `mfg_products: ${pErr.message}` };
  const products = ((productRows as ProductForCheck[]) ?? []);

  const modelIds = Array.from(new Set(products.map((p) => p.model_id).filter(Boolean))) as string[];
  const modelById = new Map<string, ModelForCheck>();
  if (modelIds.length > 0) {
    const { data: modelRows, error: mErr } = await sb
      .from('product_models')
      .select('id, allowed_options')
      .in('id', modelIds);
    if (mErr) return { byCode: out, lookupError: `product_models: ${mErr.message}` };
    for (const m of ((modelRows as ModelForCheck[]) ?? [])) modelById.set(m.id, m);
  }

  for (const p of products) {
    out.set(p.code, { product: p, model: p.model_id ? (modelById.get(p.model_id) ?? null) : null });
  }
  return { byCode: out, lookupError: null };
}

/** Canonical refusal for "the catalog could not be read, so no variant verdict
 *  was reached". A 409 the operator can retry, never a silent pass. */
export const variantCheckUnavailableResponse = (reason: string) => ({
  error: 'variant_check_failed',
  message: `Could not check this line's allowed options, so it was not saved — try again (${reason}).`,
});
