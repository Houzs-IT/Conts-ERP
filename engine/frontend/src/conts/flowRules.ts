import { missingVariantAxes } from "../vendor/shared/so-variant-rule";

export { CONTS_SOFA_MIX_RULE_ON, CONTS_ADDRESS_LINE_CAP } from "./flowFlags";
export const CONTS_PO_VARIANTS_FOLLOW_SO = true as boolean;
export const CONTS_LINES_BY_NAME = true as boolean;

export function poMissingOptionLabels(
  itemGroup: string | null | undefined,
  variants: Record<string, unknown> | null | undefined,
  itemCode: string | null,
  soVariants: Record<string, unknown> | null | undefined,
): string[] {
  const missing = missingVariantAxes(itemGroup, variants, itemCode);
  if (!CONTS_PO_VARIANTS_FOLLOW_SO || soVariants === undefined) return missing.map((a) => a.label);
  const has = (k: string) => {
    const v = (soVariants ?? {})[k];
    return v !== undefined && v !== null && String(v).trim() !== "";
  };
  return missing.filter((a) => has(a.key)).map((a) => a.label);
}

export function contsLineIdentity(input: { code?: string | null; description?: string | null; variant?: string | null }): {
  primary: string;
  secondary: string | null;
} {
  const code = String(input.code ?? "").trim();
  const name = String(input.description ?? "").trim();
  const variant = String(input.variant ?? "").trim();
  const primary = name || code;
  const sub = [code !== primary ? code : "", variant !== primary ? variant : ""].filter(Boolean).join(" · ");
  return { primary, secondary: sub || null };
}
