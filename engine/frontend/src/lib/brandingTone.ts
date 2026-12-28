import { brandingCategoryNoun, houseSofaBrandName } from "../vendor/shared/so-branding-label";

export type BrandTone = "success" | "neutral" | "warning" | "accent";

const TONE_BY_BUCKET: Record<"SOFA" | "BEDFRAME" | "MATTRESS" | "OTHER", BrandTone> = {
  SOFA: "success",
  BEDFRAME: "accent",
  MATTRESS: "warning",
  OTHER: "neutral",
};

export function brandingToneForCategory(category: string | null | undefined): BrandTone {
  return TONE_BY_BUCKET[brandingCategoryNoun(category).bucket];
}

const SOFA_BRAND_WORDS = [houseSofaBrandName("HOUZS"), houseSofaBrandName("2990")]
  .filter((n): n is string => !!n)
  .map((n) => n.toUpperCase());

export function brandingToneForLabel(label: string | null | undefined): BrandTone {
  const s = String(label ?? "").trim().toUpperCase();
  if (s.includes("DREAM CRAFTER")) return "neutral";
  if (s.includes("THE CONTS")) return "warning";
  if (!s || s === "—") return TONE_BY_BUCKET.OTHER;
  if (s.includes("MATTRES")) return TONE_BY_BUCKET.MATTRESS;
  if (s.includes("BEDFRAME") || s.includes("BED FRAME")) return TONE_BY_BUCKET.BEDFRAME;
  if (s.includes("SOFA") || SOFA_BRAND_WORDS.some((w) => s.includes(w))) return TONE_BY_BUCKET.SOFA;
  return TONE_BY_BUCKET.OTHER;
}
