// Special delivery fee rules — server-side matcher (migration 0024, #691 RuleTarget).
//
// Generalises the model-only model_special_delivery_fees lookup onto the unified
// RuleTarget abstraction. A rule's target jsonb is RuleTarget[] (scopes
// model | variant | compartment | combo); a cart/order is fed in as
// RuleLineInput[] and matched with the SAME shared deliveryTargetMatchesAnyLine
// the POS uses, so the >0.5% drift gate never sees divergent client/server
// matching. Every matching rule contributes one special fee to
// computeSoDeliveryFee (the pure pricing fn folds in the highest standalone +
// cross-followup). Fees are whole MYR in the DB → ×100 to sen here, the unit
// computeSoDeliveryFee expects.
import {
  deliveryTargetMatchesAnyLine, parseRuleTargets, splitSofaCode, type RuleLineInput,
} from '../shared';

export interface PersistedGoodsLine {
  itemCode: string;
  category: string | null;
  modelId: string | null;
  sizeCode: string | null;
  buildKey: string | null;
}

export function reconstructDeliveryRuleLines(rows: PersistedGoodsLine[]): RuleLineInput[] {
  const sofaBuilds = new Map<string, { modelId: string | null; modules: string[] }>();
  const out: RuleLineInput[] = [];
  for (const l of rows) {
    const category = String(l.category ?? '');
    const isSofa = category.toUpperCase() === 'SOFA';
    if (isSofa) {
      const compartment = splitSofaCode(l.itemCode).sizeCode;
      const buildKey = String(l.buildKey ?? '');
      if (buildKey) {
        const g = sofaBuilds.get(buildKey) ?? { modelId: l.modelId ?? null, modules: [] };
        if (compartment) g.modules.push(compartment);
        sofaBuilds.set(buildKey, g);
        continue;
      }
      out.push({
        category,
        modelId: l.modelId ?? null,
        sizeCode: null,
        builtCompartments: compartment ? [compartment] : [],
      });
      continue;
    }
    out.push({
      category,
      modelId: l.modelId ?? null,
      sizeCode: l.sizeCode ? String(l.sizeCode).toUpperCase() : null,
      builtCompartments: [],
    });
  }
  for (const g of sofaBuilds.values()) {
    out.push({ category: 'SOFA', modelId: g.modelId, sizeCode: null, builtCompartments: g.modules });
  }
  return out;
}

export async function specialDeliveryFeesForLines(
  sb: any,
  lines: RuleLineInput[],
  comboModulesById: Map<string, string[][]>,
): Promise<{ standaloneFee: number; crossCategoryFollowupFee: number }[]> {
  const { data, error } = await sb
    .from('special_delivery_fee_rules')
    .select('target, standalone_fee, cross_cat_followup_fee');
  if (error) throw error;
  const out: { standaloneFee: number; crossCategoryFollowupFee: number }[] = [];
  for (const r of (data ?? []) as Array<Record<string, unknown>>) {
    const target = r.target;
    const standalone = Number((r as { standaloneFee?: unknown }).standaloneFee ?? (r as { standalone_fee?: unknown }).standalone_fee ?? 0);
    const crossFollowup = Number((r as { crossCatFollowupFee?: unknown }).crossCatFollowupFee ?? (r as { cross_cat_followup_fee?: unknown }).cross_cat_followup_fee ?? 0);
    if (deliveryTargetMatchesAnyLine(lines, parseRuleTargets(target), comboModulesById)) {
      out.push({
        standaloneFee: standalone * 100,
        crossCategoryFollowupFee: crossFollowup * 100,
      });
    }
  }
  return out;
}
