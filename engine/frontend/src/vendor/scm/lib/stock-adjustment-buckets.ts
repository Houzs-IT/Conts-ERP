export type AdjustBucket = {
  variant_key: string;
  batch_no: string | null;
};

export const NO_BUCKET_PICKED = '';

export function bucketKey(b: AdjustBucket): string {
  return JSON.stringify([b.variant_key, b.batch_no ?? null]);
}
