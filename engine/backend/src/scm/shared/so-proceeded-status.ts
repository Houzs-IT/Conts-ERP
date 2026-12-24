export const PROCEED_FROM_STATUS = 'CONFIRMED';
export const PROCEED_TO_STATUS = 'IN_PRODUCTION';

export function statusAfterProcessingDateSet(input: {
  currentStatus: string | null | undefined;
  storedProcessingDate: string | null;
  effectiveProcessingDate: string | null;
}): string | null {
  const had = !!(input.storedProcessingDate ?? '').trim();
  const has = !!(input.effectiveProcessingDate ?? '').trim();
  if (had || !has) return null;
  const cur = String(input.currentStatus ?? '').trim().toUpperCase();
  if (cur !== PROCEED_FROM_STATUS) return null;
  return PROCEED_TO_STATUS;
}

export function statusAfterProcessingDateCleared(input: {
  currentStatus: string | null | undefined;
  storedProcessingDate: string | null;
  effectiveProcessingDate: string | null;
  hasDownstream: boolean;
}): string | null {
  const had = !!(input.storedProcessingDate ?? '').trim();
  const has = !!(input.effectiveProcessingDate ?? '').trim();
  if (!had || has) return null;
  if (input.hasDownstream) return null;
  const cur = String(input.currentStatus ?? '').trim().toUpperCase();
  if (cur !== PROCEED_TO_STATUS) return null;
  return PROCEED_FROM_STATUS;
}
