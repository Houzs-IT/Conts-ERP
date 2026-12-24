export interface LineIdentity {
  primary: string;
  secondary: string | null;
}

const clean = (v: unknown): string => (v == null ? '' : String(v).trim());

export function lineIdentity(input: {
  code?: string | null;
  description?: string | null;
  variant?: string | null;
}): LineIdentity {
  const code = clean(input.code);
  const description = clean(input.description);
  const variant = clean(input.variant);

  const primary = description || code;

  const secondary = variant && variant !== primary ? variant : null;

  return { primary, secondary };
}

export function orderLineIdentity(input: {
  code?: string | null;
  description?: string | null;
  variant?: string | null;
}): LineIdentity {
  const code = clean(input.code);
  const description = clean(input.description);
  const variant = clean(input.variant);

  const primary = code || description;

  const secondary = variant && variant !== primary ? variant : null;

  return { primary, secondary };
}
