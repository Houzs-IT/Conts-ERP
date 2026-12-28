export const FABRIC_IDENTITY_KEYS: readonly string[] = [
  'fabricCode', 'colourId', 'fabricId', 'fabricLabel', 'colourLabel', 'colourHex',
];

export const NEVER_INHERITED_KEYS: readonly string[] = [
  'remark', 'buildKey',
  'extraAddonNote', 'extraAddonAmountRM',
];

export const SPECIAL_ORDER_KEYS: readonly string[] = [
  'specials', 'specialLabels', 'specialChoices',
];

export const CASCADE_CATEGORIES: ReadonlySet<string> = new Set(['sofa']);

export const SOFA_CATEGORY = 'sofa';

export const FABRIC_FOLLOWER_CATEGORIES: ReadonlySet<string> = new Set(['fabric_accessory']);

export type CascadeLine = {
  category: string;
  variants: Record<string, unknown>;
};

export type MasterVariantSnapshot = Readonly<Record<string, Record<string, unknown>>>;

export type CascadeResult = {
  variants: Record<string, unknown>[];
  masters: MasterVariantSnapshot;
};

const isBlank = (v: unknown): boolean =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

const buildKeyOf = (v: Record<string, unknown>): string =>
  typeof v.buildKey === 'string' ? v.buildKey : '';

export function masterVariantsByCategory(
  lines: readonly CascadeLine[],
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const l of lines) {
    if (!l.category) continue;
    if (l.category in out) continue;
    out[l.category] = l.variants;
  }
  return out;
}

export function seedableMasterVariants(
  lines: readonly CascadeLine[],
  categories: ReadonlySet<string> | null,
): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const l of lines) {
    if (!l.category) continue;
    if (categories && !categories.has(l.category)) continue;
    if (l.category in out) continue;
    if (Object.keys(l.variants).length > 0) out[l.category] = l.variants;
  }
  return out;
}

export function seedFollowerVariants(
  masterVariants: Record<string, unknown> | undefined | null,
): Record<string, unknown> {
  if (!masterVariants) return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(masterVariants)) {
    if (NEVER_INHERITED_KEYS.includes(k)) continue;
    if (SPECIAL_ORDER_KEYS.includes(k)) continue;
    out[k] = v;
  }
  return out;
}

export function followerVariants(
  master: Record<string, unknown>,
  follower: Record<string, unknown>,
  previousMaster: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const masterBk = buildKeyOf(master);
  const followerBk = buildKeyOf(follower);
  const differentSofa = masterBk !== '' && followerBk !== '' && masterBk !== followerBk;

  const patch: Record<string, unknown> = {};
  let changed = false;
  for (const [k, masterVal] of Object.entries(master)) {
    if (NEVER_INHERITED_KEYS.includes(k)) continue;
    if (differentSofa && (FABRIC_IDENTITY_KEYS.includes(k) || SPECIAL_ORDER_KEYS.includes(k))) continue;
    if (isBlank(masterVal)) continue;
    const masterMoved = previousMaster !== undefined && previousMaster[k] !== masterVal;
    if (!masterMoved && !isBlank(follower[k])) continue;
    if (follower[k] === masterVal) continue;
    patch[k] = masterVal;
    changed = true;
  }
  return changed ? { ...follower, ...patch } : follower;
}

export function fabricFollowerVariants(
  sofaMaster: Record<string, unknown>,
  follower: Record<string, unknown>,
  previousSofaMaster: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  let changed = false;
  for (const k of FABRIC_IDENTITY_KEYS) {
    const masterVal = sofaMaster[k];
    if (isBlank(masterVal)) continue;
    const masterMoved = previousSofaMaster !== undefined && previousSofaMaster[k] !== masterVal;
    if (!masterMoved && !isBlank(follower[k])) continue;
    if (follower[k] === masterVal) continue;
    patch[k] = masterVal;
    changed = true;
  }
  return changed ? { ...follower, ...patch } : follower;
}

export function cascadeMasterVariants(
  lines: readonly CascadeLine[],
  previousMasters: MasterVariantSnapshot,
  cascadeCategories: ReadonlySet<string> | null,
): CascadeResult {
  const masterIdx: Record<string, number> = {};
  lines.forEach((l, idx) => {
    if (!l.category) return;
    if (l.category in masterIdx) return;
    masterIdx[l.category] = idx;
  });

  const sofaCascading = cascadeCategories === null || cascadeCategories.has(SOFA_CATEGORY);

  const variants = lines.map((l, idx) => {
    if (!l.category) return l.variants;
    if (FABRIC_FOLLOWER_CATEGORIES.has(l.category)) {
      if (!sofaCascading || !(SOFA_CATEGORY in masterIdx)) return l.variants;
      const sofaIdx = masterIdx[SOFA_CATEGORY]!;
      return fabricFollowerVariants(lines[sofaIdx]!.variants, l.variants, previousMasters[SOFA_CATEGORY]);
    }
    if (cascadeCategories !== null && !cascadeCategories.has(l.category)) return l.variants;
    if (masterIdx[l.category] === idx) return l.variants;
    const master = lines[masterIdx[l.category]!]!.variants;
    return followerVariants(master, l.variants, previousMasters[l.category]);
  });

  const masters: Record<string, Record<string, unknown>> = {};
  for (const [cat, idx] of Object.entries(masterIdx)) {
    masters[cat] = lines[idx]!.variants;
  }
  return { variants, masters };
}
