import { authedFetch } from './authed-fetch';

/**
 * Return `header` with `scanToken` stamped on it, or unchanged when the token
 * could not be obtained.
 *
 * `id` is a REQUIRED argument rather than something read off `header`: the
 * Consignment Note print reuses the delivery-order renderer, and a CN must never
 * grow a control that flips a DELIVERY ORDER's status. Making the caller name
 * the delivery order it means keeps that impossible by accident — the same
 * reason the old field was explicit.
 */
export async function armDoScanToken<T extends object>(
  header: T,
  id: string,
): Promise<T & { scanToken?: string }> {
  try {
    const { scanToken } = await authedFetch<{ scanToken?: string }>(
      `/delivery-orders-mfg/${encodeURIComponent(id)}/scan-token`,
    );
    return scanToken ? { ...header, scanToken } : header;
  } catch {
    return header;
  }
}
