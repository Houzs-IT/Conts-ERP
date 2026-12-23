import { refusalOf, type DocHeader } from '../../lib/renovation/api';
import { useAskCustomer, type CustomerForSo } from './useAskCustomer';

type CustomerHeader = Pick<DocHeader, 'attention' | 'customerName' | 'customerPhone'>;

export function useConvertAskingCustomer(): <Converted>(header: CustomerHeader, convert: (customer?: CustomerForSo) => Promise<Converted>) => Promise<Converted | null> {
  const askCustomer = useAskCustomer();
  return async (header, convert) => {
    try {
      return await convert();
    } catch (error) {
      if (refusalOf(error).code !== 'customer_details_missing') throw error;
    }
    const customer = await askCustomer({
      customerName: header.customerName.trim() || header.attention.trim(), customerPhone: header.customerPhone ?? '',
    }, 'Convert');
    return customer && convert(customer);
  };
}
