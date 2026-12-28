import { MAIN_CATEGORIES, normCategory } from './so-readiness';

export type ListBrandingLine = {
  doc_no: string;
  item_group: string | null;
  branding: string | null;
  item_code: string | null;
};

export function brandForHeader(label: string, brands: readonly string[]): string | null {
  const exact = brands.find((b) => b === label);
  if (exact) return exact;
  const lower = label.toLowerCase();
  return brands.find((b) => b.toLowerCase() === lower) ?? null;
}

export function deriveListFirstItemBranding(
  lines: ReadonlyArray<ListBrandingLine>,
  productCategory: ReadonlyMap<string, string>,
  productBranding: ReadonlyMap<string, string>,
): Map<string, { category: string | null; branding: string | null }> {
  const resolveLineCat = (code: string | null, group: string | null): string =>
    (code ? productCategory.get(code) : undefined) ?? normCategory(group);

  const first = new Map<string, ListBrandingLine>();
  const rep = new Map<string, { line: ListBrandingLine; cat: string }>();
  const cats = new Map<string, Set<string>>();
  for (const l of lines) {
    if (!first.has(l.doc_no)) first.set(l.doc_no, l);
    const cat = resolveLineCat(l.item_code, l.item_group);
    if (!rep.has(l.doc_no) && MAIN_CATEGORIES.has(cat)) rep.set(l.doc_no, { line: l, cat });
    let s = cats.get(l.doc_no);
    if (!s) { s = new Set(); cats.set(l.doc_no, s); }
    s.add(cat);
  }

  const out = new Map<string, { category: string | null; branding: string | null }>();
  for (const [docNo, firstLine] of first) {
    const r = rep.get(docNo);
    const line = r ? r.line : firstLine;
    const category = r ? r.cat : normCategory(firstLine.item_group);
    let branding = line.branding ?? null;
    if (category === 'MATTRESS') {
      const skuBrand = line.item_code ? productBranding.get(line.item_code) : undefined;
      if (skuBrand && skuBrand.trim()) branding = skuBrand;
    }
    if (!branding || !branding.trim()) {
      const s = cats.get(docNo);
      if (s && s.has('BEDFRAME') && !s.has('MATTRESS') && !s.has('SOFA')) branding = 'BEDFRAME';
    }
    out.set(docNo, { category, branding });
  }
  return out;
}
