import { refusalOf, type DocHeader } from '../../lib/renovation/api';
import { deliveryAddressFromRefusal, type DeliveryAddress } from './deliveryAddressGap';
import { useAskCustomer, type CustomerForSo } from './useAskCustomer';

type CustomerHeader = Pick<DocHeader, 'attention' | 'customerName' | 'customerPhone'>;

const ASKABLE_REFUSALS: ReadonlyArray<string | null> = ['customer_details_missing', 'delivery_address_missing'];

export function useConvertAskingCustomer(): <Converted>(header: CustomerHeader, convert: (customer?: CustomerForSo) => Promise<Converted>) => Promise<Converted | null> {
  const askCustomer = useAskCustomer();
  return async (header, convert) => {
    let deliveryAddress: DeliveryAddress | undefined;
    try {
      return await convert();
    } catch (error) {
      const refusal = refusalOf(error);
      if (!ASKABLE_REFUSALS.includes(refusal.code)) throw error;
      deliveryAddress = deliveryAddressFromRefusal(refusal.detail);
    }
    const customer = await askCustomer({
      customerName: header.customerName.trim() || header.attention.trim(), customerPhone: header.customerPhone ?? '', deliveryAddress,
    }, 'Convert');
    return customer && convert(customer);
  };
}
