export const ASSR_PRODUCT_CATEGORIES_ENDPOINT = "/api/assr/lookups/product-categories";

export function splitCategories(v: string | null | undefined): string[] {
  return (v ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function categoryChipList(options: string[], value: string[]): string[] {
  return [...options, ...value.filter((v) => !options.includes(v))];
}

export function toggleCategory(value: string[], name: string): string[] {
  return value.includes(name) ? value.filter((x) => x !== name) : [...value, name];
}
