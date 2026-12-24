export type ColumnPrefShape = {
  key: string;
  alwaysVisible?: boolean;
  defaultHidden?: boolean;
};

export type ColumnPrefs = {
  order?: string[];
  hidden: string[];
  shown: string[];
};

export function materializeColumnPrefs(
  columns: ColumnPrefShape[],
  effectiveHidden: ReadonlySet<string>,
): Required<ColumnPrefs> {
  const movable = columns.filter((c) => !c.alwaysVisible);
  return {
    order: movable.map((c) => c.key),
    hidden: movable.filter((c) => effectiveHidden.has(c.key)).map((c) => c.key),
    shown: movable
      .filter((c) => c.defaultHidden && !effectiveHidden.has(c.key))
      .map((c) => c.key),
  };
}

export function toggleColumnPrefs(
  columns: ColumnPrefShape[],
  effectiveHidden: ReadonlySet<string>,
  key: string,
  current: { hidden: string[]; shown: string[] },
  baselineActive: boolean,
): ColumnPrefs {
  const base = baselineActive ? materializeColumnPrefs(columns, effectiveHidden) : null;
  const hidden = new Set(base ? base.hidden : current.hidden);
  const shown = new Set(base ? base.shown : current.shown);
  if (effectiveHidden.has(key)) {
    hidden.delete(key);
    if (columns.find((c) => c.key === key)?.defaultHidden) shown.add(key);
  } else {
    hidden.add(key);
    shown.delete(key);
  }
  return { order: base?.order, hidden: [...hidden], shown: [...shown] };
}

export function showAllColumnPrefs(
  columns: ColumnPrefShape[],
  effectiveHidden: ReadonlySet<string>,
  baselineActive: boolean,
): ColumnPrefs {
  const movable = columns.filter((c) => !c.alwaysVisible);
  return {
    order: baselineActive ? materializeColumnPrefs(columns, effectiveHidden).order : undefined,
    hidden: [],
    shown: movable.filter((c) => c.defaultHidden).map((c) => c.key),
  };
}
