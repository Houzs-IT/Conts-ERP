export interface CascadableLine {
  lineDeliveryDate?: string | null;
  lineDeliveryDateOverridden?: boolean;
}

export function cascadeLineDeliveryDate<T extends CascadableLine>(
  lines: readonly T[],
  headerDate: string | null | undefined,
): T[] | null {
  const target = headerDate || null;
  const next = lines.map((l) => {
    if (l.lineDeliveryDateOverridden) return l;
    if ((l.lineDeliveryDate ?? null) === target) return l;
    return { ...l, lineDeliveryDate: target };
  });
  return next.some((l, i) => l !== lines[i]) ? next : null;
}
