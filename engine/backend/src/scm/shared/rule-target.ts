// ----------------------------------------------------------------------------
// Unified rule targeting — the SINGLE source of truth for "which product lines a
// promo/fee rule covers". Ported from 2990 (#691) for the special-delivery-fee
// matcher (migration 0024). On the POS the same code runs the cart preview;
// here it runs the server recompute, so the two MUST match (honest-pricing: the
// >0.5% drift check breaks the moment client/server matching diverges).
//
// A rule's targeting is a RuleTarget[]. Each entry is one Model plus a scope:
//   - 'model'       → any variant / any build of that Model
//   - 'variant'     → only the listed mfg size_codes (mattress / bedframe)
//   - 'combo'       → sofa builds covering any listed combo's slots (subset match)
//   - 'compartment' → sofa builds that CONTAIN any listed compartment module
// Lists inside an entry are OR'd; entries are OR'd. An EMPTY RuleTarget[] means
// "all models of the rule's category" (the caller scopes category).
// ----------------------------------------------------------------------------
import { matchComboSubset } from './sofa-combo-pricing';
import { normalizeCompartmentCode } from './sofa-build';

export type RuleTargetScope = 'model' | 'variant' | 'combo' | 'compartment';

export interface TargetRefinement {
  scope: RuleTargetScope;
  sizeCodes?: string[];
  comboIds?: string[];
  compartments?: string[];
}

export interface RuleTarget extends TargetRefinement {
  modelId: string;
}

export interface RuleLineInput {
  category: string;
  modelId: string | null;
  sizeCode: string | null;
  builtCompartments: string[];
}

const isSofaCat = (c: string): boolean => String(c ?? '').toUpperCase() === 'SOFA';

const cleanStrArr = (v: unknown): string[] =>
  Array.isArray(v)
    ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim())
    : [];

export function parseTargetRefinement(raw: unknown): TargetRefinement | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const scope: RuleTargetScope =
    r.scope === 'variant' || r.scope === 'combo' || r.scope === 'compartment' ? r.scope : 'model';
  if (scope === 'model') return { scope };
  if (scope === 'variant') {
    const sizeCodes = cleanStrArr(r.sizeCodes).map((s) => s.toUpperCase());
    return sizeCodes.length ? { scope, sizeCodes } : null;
  }
  if (scope === 'compartment') {
    const compartments = cleanStrArr(r.compartments);
    return compartments.length ? { scope, compartments } : null;
  }
  const comboIds = cleanStrArr(r.comboIds);
  const legacy = typeof r.comboId === 'string' && r.comboId.trim() ? [r.comboId.trim()] : [];
  const all = comboIds.length ? comboIds : legacy;
  return all.length ? { scope, comboIds: all } : null;
}

export function parseRuleTargets(raw: unknown): RuleTarget[] {
  if (!Array.isArray(raw)) return [];
  const out: RuleTarget[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const mid = (e as Record<string, unknown>).modelId;
    const modelId = typeof mid === 'string' ? mid.trim() : '';
    const ref = parseTargetRefinement(e);
    if (!ref) continue;
    if (ref.scope !== 'combo' && !modelId) continue;
    out.push({ modelId, ...ref });
  }
  return out;
}

export function refinementMatchesLine(
  line: RuleLineInput,
  ref: TargetRefinement,
  comboModulesById: Map<string, string[][]>,
): boolean {
  const sofa = isSofaCat(line.category);
  switch (ref.scope) {
    case 'model':
      return true;
    case 'variant': {
      if (sofa) return false;
      const sc = (line.sizeCode ?? '').toUpperCase();
      return sc !== '' && (ref.sizeCodes ?? []).map((s) => s.toUpperCase()).includes(sc);
    }
    case 'compartment': {
      if (!sofa) return false;
      const built = new Set(line.builtCompartments.map((m) => normalizeCompartmentCode(m)));
      return (ref.compartments ?? []).some((c) => built.has(normalizeCompartmentCode(c)));
    }
    case 'combo': {
      if (!sofa) return false;
      const built = line.builtCompartments.map((m) => normalizeCompartmentCode(m));
      return (ref.comboIds ?? []).some((id) => {
        const slots = comboModulesById.get(id);
        return slots ? matchComboSubset(built, slots) !== null : false;
      });
    }
    default:
      return false;
  }
}

export function lineMatchesTarget(
  line: RuleLineInput,
  target: RuleTarget,
  comboModulesById: Map<string, string[][]>,
): boolean {
  if (target.scope !== 'combo' && target.modelId !== line.modelId) return false;
  return refinementMatchesLine(line, target, comboModulesById);
}

export function lineMatchesTargets(
  line: RuleLineInput,
  targets: RuleTarget[],
  comboModulesById: Map<string, string[][]>,
): boolean {
  if (targets.length === 0) return true;
  return targets.some((t) => lineMatchesTarget(line, t, comboModulesById));
}

const NO_COMBOS: Map<string, string[][]> = new Map();

export function passesRefinementColumns(
  line: RuleLineInput,
  sizeCodes: string[] | null | undefined,
  compartments: string[] | null | undefined,
): boolean {
  const sc = (sizeCodes ?? []).filter((x) => typeof x === 'string' && x.trim() !== '');
  const cp = (compartments ?? []).filter((x) => typeof x === 'string' && x.trim() !== '');
  if (sc.length === 0 && cp.length === 0) return true;
  if (sc.length > 0 && refinementMatchesLine(line, { scope: 'variant', sizeCodes: sc }, NO_COMBOS)) return true;
  if (cp.length > 0 && refinementMatchesLine(line, { scope: 'compartment', compartments: cp }, NO_COMBOS)) return true;
  return false;
}
