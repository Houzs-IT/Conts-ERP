import { CONTS_SOFA_MIX_RULE_ON } from '../../conts/flowFlags';
import { isColourKiv } from './variant-summary';

export type VariantAxis = {
  key: string;
  label: string;
  aliases: readonly string[];
  required?: boolean;
};

export const REQUIRED_VARIANT_AXES_BY_CATEGORY: Record<string, readonly VariantAxis[]> = {
  bedframe: [
    { key: 'divanHeight', label: 'Divan Height', aliases: ['divanHeight'] },
    { key: 'legHeight',   label: 'Leg Height',   aliases: ['legHeight'] },
    { key: 'gap',         label: 'Gap',          aliases: ['gap'] },
    { key: 'fabricCode',  label: 'Fabrics',      aliases: ['fabricCode', 'colorCode', 'colourCode', 'fabricColor'] },
  ],
  sofa: [
    { key: 'seatHeight',  label: 'Seat Size',    aliases: ['seatHeight', 'depth', 'seatSize'] },
    { key: 'legHeight',   label: 'Leg Height',   aliases: ['legHeight', 'sofaLegHeight'], required: false },
    { key: 'fabricCode',  label: 'Fabrics',      aliases: ['fabricCode', 'colorCode', 'colourCode', 'fabricColor'] },
  ],
  fabric_accessory: [
    { key: 'fabricCode',  label: 'Fabrics',      aliases: ['fabricCode', 'colorCode', 'colourCode', 'fabricColor'] },
  ],
  curtain: [
    { key: 'fabricCode',  label: 'Fabrics',      aliases: ['fabricCode', 'colorCode', 'colourCode', 'fabricColor'] },
  ],
};

function mainCategory(raw: string | null | undefined): '' | 'SOFA' | 'BEDFRAME' | 'MATTRESS' {
  const g = (raw ?? '').trim().toUpperCase();
  if (g.includes('BEDFRAME')) return 'BEDFRAME';
  if (g.includes('SOFA'))     return 'SOFA';
  if (g.includes('MATTRESS')) return 'MATTRESS';
  return '';
}

export function hasSofaMixConflict(itemGroups: Array<string | null | undefined>): boolean {
  if (!CONTS_SOFA_MIX_RULE_ON) return false;
  const cats = itemGroups.map(mainCategory);
  return cats.includes('SOFA')
    && cats.some((c) => c === 'BEDFRAME' || c === 'MATTRESS');
}

export function sofaMixIntroduced(
  before: Array<string | null | undefined>,
  after: Array<string | null | undefined>,
): boolean {
  return hasSofaMixConflict(after) && !hasSofaMixConflict(before);
}

export const SOFA_MIX_MESSAGE =
  "A sofa order can't be mixed with bedframe or mattress items — use a separate order.";

const isEmpty = (val: unknown): boolean =>
  val === undefined || val === null || String(val).trim() === '';

export const isDivanOnly = (itemCode: string | null | undefined): boolean =>
  /\bDIVAN\s*ONLY\b/i.test(itemCode ?? '');

export const isDivanlessFrame = (itemCode: string | null | undefined): boolean =>
  /ADJUSTABLE|\(S?S\+S\)|DOUBLE\s*D[AE]C?KER|\bDDB/i.test(itemCode ?? '');

const SEATLESS_PIECE = /^(CONSOLE|CT)\b/i;

const compartmentOfCode = (itemCode: string | null | undefined): string => {
  const c = String(itemCode ?? '').toUpperCase();
  const i = c.indexOf('-');
  return i < 0 ? '' : c.slice(i + 1);
};

export const isSeatlessPiece = (itemCode: string | null | undefined): boolean =>
  SEATLESS_PIECE.test(compartmentOfCode(itemCode));

const DIVANLESS_AXES = new Set(['divanHeight', 'legHeight', 'gap']);

export function missingVariantAxes(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
  itemCode: string | null,
): VariantAxis[] {
  const axes = REQUIRED_VARIANT_AXES_BY_CATEGORY[(itemGroup ?? '').toLowerCase()];
  if (!axes) return [];
  const v = variants ?? {};
  const skipGap = isDivanOnly(itemCode);
  const skipBase = isDivanlessFrame(itemCode);
  const skipSeat = isSeatlessPiece(itemCode);
  return axes.filter(
    (axis) =>
      axis.required !== false &&
      !(skipGap && axis.key === 'gap') &&
      !(skipBase && DIVANLESS_AXES.has(axis.key)) &&
      !(skipSeat && axis.key === 'seatHeight') &&
      axis.aliases.every((k) => isEmpty(v[k])),
  );
}

export function missingConfirmVariantAxes(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
  itemCode: string | null,
): VariantAxis[] {
  const missing = missingVariantAxes(itemGroup, variants, itemCode);
  if (missing.length === 0) return missing;
  return isColourKiv(variants ?? null)
    ? missing.filter((axis) => axis.key !== 'fabricCode')
    : missing;
}

export function canonicalizeVariants(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
): Record<string, unknown> {
  const v: Record<string, unknown> = { ...(variants ?? {}) };
  const axes = REQUIRED_VARIANT_AXES_BY_CATEGORY[(itemGroup ?? '').toLowerCase()];
  if (!axes) return v;
  for (const axis of axes) {
    for (const alias of axis.aliases) {
      if (alias === axis.key) continue;
      if (!(alias in v)) continue;
      if (isEmpty(v[axis.key]) && !isEmpty(v[alias])) v[axis.key] = v[alias];
      delete v[alias];
    }
  }
  return v;
}
