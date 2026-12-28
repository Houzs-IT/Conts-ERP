import { refinementMatchesLine, type RuleTarget, type RuleLineInput } from './rule-target';

export function deliveryTargetMatchesAnyLine(
  lines: RuleLineInput[],
  targets: RuleTarget[],
  comboModulesById: Map<string, string[][]>,
): boolean {
  return targets.some((t) =>
    lines.some((line) => {
      const needsModel = t.scope === 'model' || t.scope === 'variant';
      if (needsModel && t.modelId && t.modelId !== line.modelId) return false;
      return refinementMatchesLine(line, t, comboModulesById);
    }),
  );
}
