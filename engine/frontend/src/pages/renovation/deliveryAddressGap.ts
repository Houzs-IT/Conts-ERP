export interface DeliveryAddress { address1: string; address2: string; state: string; city: string; postcode: string; country: string }

const REQUIRED_PARTS = [
  ['address1', 'address line 1'], ['address2', 'address line 2'], ['state', 'state'], ['city', 'city'], ['postcode', 'postcode'],
] as const satisfies ReadonlyArray<readonly [keyof DeliveryAddress, string]>;

export function deliveryAddressGap(address: DeliveryAddress): string | null {
  const missingParts = REQUIRED_PARTS.filter(([part]) => !address[part].trim()).map(([, label]) => label);
  return missingParts.length ? `Enter the ${missingParts.join(', ')}.` : null;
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
