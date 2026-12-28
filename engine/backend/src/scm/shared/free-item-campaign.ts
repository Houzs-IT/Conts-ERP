// Free Item Campaign (standalone giveaway, no qualifying purchase). Pure,
// shared by the POS cart "Make free" button and the server SO validator so the
// two NEVER drift (honest-pricing). A campaign lists eligible targets; each
// target is a Model + scope (model / variant / combo / compartment) — see
// rule-target.ts (the unified matcher). Ported from 2990 (#691, Wave 1).
import { lineMatchesTargets, parseRuleTargets, type RuleTarget } from './rule-target';

export type FreeItemEligibility = RuleTarget;

export interface FreeItemCampaign {
  id: string;
  name: string;
  active: boolean;
  maxFreeQty: number;
  eligible: RuleTarget[];
}

export interface FreeItemLineInput {
  category: string;
  modelId: string | null;
  sizeCode: string | null;
  builtModuleIds: string[];
}

export function parseFreeItemEligible(raw: unknown): RuleTarget[] {
  return parseRuleTargets(raw);
}

export function isFreeItemLine(variants: unknown): boolean {
  const v = variants as { freeItem?: { campaignId?: unknown } } | null;
  return Boolean(v?.freeItem && typeof v.freeItem === 'object' && v.freeItem.campaignId);
}

export function campaignsCoveringLine(
  line: FreeItemLineInput,
  campaigns: FreeItemCampaign[],
  comboModulesById: Map<string, string[][]>,
): FreeItemCampaign[] {
  if (!line.modelId) return [];
  const li = {
    category: line.category,
    modelId: line.modelId,
    sizeCode: line.sizeCode,
    builtCompartments: line.builtModuleIds,
  };
  // A Free Item Campaign must list explicit targets — an EMPTY eligible covers
  // NOTHING (mirrors the original `eligible.some()`, where [].some() === false).
  // The matcher's "empty = all of category" is a PWP-only semantic (PWP carries
  // a trigger/reward category to scope it); applying it here would make every
  // Model in every category free-eligible. Guard before delegating.
  return campaigns.filter(
    (c) => c.active && c.eligible.length > 0 && lineMatchesTargets(li, c.eligible, comboModulesById),
  );
}
