export interface DeliveryAddress { address1: string; address2: string; state: string; city: string; postcode: string; country: string }

const REQUIRED_PARTS = [
  ['address1', 'address line 1'], ['address2', 'address line 2'], ['state', 'state'], ['city', 'city'], ['postcode', 'postcode'],
] as const satisfies ReadonlyArray<readonly [keyof DeliveryAddress, string]>;

export function deliveryAddressGap(address: DeliveryAddress): string | null {
  const missingParts = REQUIRED_PARTS.filter(([part]) => !address[part].trim()).map(([, label]) => label);
  return missingParts.length ? `Enter the ${missingParts.join(', ')}.` : null;
}

/** The parts of the sales order's address picked from the lists (state, city) or typed (postcode) that neither the
 *  quotation nor its project has yet. The quotation form names them, so the gap shows before the customer accepts
 *  rather than at Convert (walk W1-1, 26 Dec 2026). The quotation's own value first, then the project's, the order
 *  renovation-doc-flow.ts contractAddress takes them in. */
export function quotationAddressGap(
  header: { state?: string; city?: string; postcode?: string },
  project: { state?: string; city?: string; postcode?: string } | null | undefined,
): Array<'state' | 'city' | 'postcode'> {
  const has = (k: 'state' | 'city' | 'postcode') => !!((header[k] ?? '').trim() || (project?.[k] ?? '').trim());
  return (['state', 'city', 'postcode'] as const).filter((k) => !has(k));
}

export function deliveryAddressFromRefusal(detail: Record<string, unknown>): DeliveryAddress | undefined {
  const sent = detail.deliveryAddress;
  if (typeof sent !== 'object' || sent === null) return undefined;
  const textOf = (part: keyof DeliveryAddress): string => {
    const sentPart: unknown = Reflect.get(sent, part);
    return typeof sentPart === 'string' ? sentPart : '';
  };
  return {
    address1: textOf('address1'), address2: textOf('address2'), state: textOf('state'), city: textOf('city'), postcode: textOf('postcode'), country: textOf('country'),
  };
}
