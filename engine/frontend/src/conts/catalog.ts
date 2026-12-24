export const CONTS_RENOVATION_CATALOG = true as boolean;

export const CONTS_HIDDEN_PRODUCT_TABS: ReadonlySet<string> = new Set(
  CONTS_RENOVATION_CATALOG ? ["modular", "categories"] : [],
);

export const CONTS_HIDDEN_MAINTENANCE_KEYS: ReadonlySet<string> = new Set<string>();

export function visibleProductTabs<T extends { value: string }>(tabs: readonly T[]): T[] {
  return tabs.filter((t) => !CONTS_HIDDEN_PRODUCT_TABS.has(t.value));
}

export function resolveProductTab<T extends string>(fromUrl: string | null, all: readonly T[]): T | "sku" {
  const t = fromUrl ?? "sku";
  return (all as readonly string[]).includes(t) && !CONTS_HIDDEN_PRODUCT_TABS.has(t) ? (t as T) : "sku";
}
