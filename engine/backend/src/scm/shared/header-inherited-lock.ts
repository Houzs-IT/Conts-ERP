export const normLock = (v: unknown): string => (v === null || v === undefined ? '' : String(v));

export function changedLockedCols(
  lockCols: ReadonlySet<string>,
  updates: Record<string, unknown>,
  before: Record<string, unknown>,
): string[] {
  return [...lockCols].filter(
    (col) => col in updates && normLock(updates[col]) !== normLock(before[col]),
  );
}

export function identityLockedRefusal(opts: {
  error: string;
  fields: string[];
  labels: Record<string, string>;
  what: string;
  child: string;
  ownFields: string;
}) {
  const names = opts.fields.map((f) => opts.labels[f] ?? f);
  return {
    error: opts.error,
    message:
      `The ${names.join(', ')} on this ${opts.what} is already reflected in a ${opts.child}, so it `
      + `cannot be changed here. Cancel the downstream document first, then edit the ${opts.what}. `
      + `Its ${opts.ownFields} are still editable.`,
    fields: opts.fields,
  };
}
