export type MobileLineAddIntent = { addIdempotencyKey: string };

export function mobileLineAddHeaders(
  line: MobileLineAddIntent,
  leaseToken: string,
): Record<string, string> {
  return {
    'X-SO-Edit-Lease': leaseToken,
    'Idempotency-Key': line.addIdempotencyKey,
  };
}
