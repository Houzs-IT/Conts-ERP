export const TOTAL_HEIGHT_PARTS = ['divanHeight', 'legHeight', 'gap'] as const;

export const isTotalHeightPart = (key: unknown): boolean =>
  (TOTAL_HEIGHT_PARTS as readonly string[]).includes(String(key));

export const isTotalHeightCategory = (category: unknown): boolean =>
  String(category ?? '').trim().toLowerCase() === 'bedframe';

export const parseInches = (s: unknown): number => {
  if (s == null) return 0;
  const m = String(s).match(/(-?\d+(?:\.\d+)?)/);
  return m && m[1] ? Number(m[1]) : 0;
};

export function computeTotalHeight(
  category: unknown,
  variants: Record<string, unknown> | null | undefined,
): string {
  if (!isTotalHeightCategory(category)) return '';
  const v = variants ?? {};
  const d = parseInches(v.divanHeight);
  const l = parseInches(v.legHeight);
  const g = parseInches(v.gap);
  if (d === 0 && l === 0 && g === 0) return '';
  return `${d + l + g}"`;
}

export function totalHeightPatch(
  category: unknown,
  variants: Record<string, unknown> | null | undefined,
): { totalHeight: string } | null {
  if (!isTotalHeightCategory(category)) return null;
  const next = computeTotalHeight(category, variants);
  const current = String((variants ?? {}).totalHeight ?? '');
  return current === next ? null : { totalHeight: next };
}
