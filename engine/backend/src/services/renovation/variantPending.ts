import { variantCategoryOf } from "../../scm/lib/renovation-flow-rules";
import { missingVariantAxes } from "../../scm/shared/so-variant-rule";

export interface VariantLine {
  id?: string;
  docNo?: string | null;
  description?: string | null;
  itemCode: string | null;
  itemGroup: string | null;
  prodCategory: string | null;
  prodSub: string | null;
  variants: Record<string, unknown> | null;
}

export interface VariantPending {
  itemCode: string;
  missing: string[];
  id?: string;
  docNo?: string | null;
  description?: string | null;
  category?: string;
  variants?: Record<string, unknown>;
}

export function variantGroupOf(l: Pick<VariantLine, "itemGroup" | "prodCategory" | "prodSub">): string {
  const fromCatalog = l.prodCategory ? variantCategoryOf(l.prodCategory, l.prodSub) : null;
  return (fromCatalog ?? l.itemGroup ?? "").toLowerCase();
}

export function pendingVariants(lines: readonly VariantLine[]): VariantPending[] {
  const out: VariantPending[] = [];
  for (const l of lines) {
    const group = variantGroupOf(l);
    const missing = missingVariantAxes(group, l.variants, l.itemCode ?? null).map((a) => a.label);
    if (missing.length === 0) continue;
    out.push({
      itemCode: l.itemCode ?? "", missing,
      ...(l.id !== undefined ? {
        id: l.id, docNo: l.docNo ?? null, description: l.description ?? null,
        category: l.prodCategory ? variantCategoryOf(l.prodCategory, l.prodSub) ?? group.toUpperCase() : group.toUpperCase(),
        variants: l.variants ?? {},
      } : {}),
    });
  }
  return out;
}
