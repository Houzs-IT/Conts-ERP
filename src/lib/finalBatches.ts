export const FINALISE_LIMIT = 200;

export const FINAL_BATCH = 100;

export function finalBatches<T>(ownerIds: T[], size = FINAL_BATCH): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ownerIds.length; i += size) out.push(ownerIds.slice(i, i + size));
  return out;
}
