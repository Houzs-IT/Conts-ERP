import { PhoneInput } from '../../vendor/scm/components/PhoneInput';
import { usePrompt } from '../../vendor/scm/components/PromptDialog';
import { refusalOf, type DocHeader } from '../../lib/renovation/api';
import { customerPhoneForSo } from './customerPhoneForSo';
import { inputCls } from './shared';

export interface CustomerForSo { customerName: string; customerPhone: string }

type CustomerHeader = Pick<DocHeader, 'attention' | 'customerName' | 'customerPhone'>;

export function useConvertAskingCustomer(): <Converted>(header: CustomerHeader, convert: (customer?: CustomerForSo) => Promise<Converted>) => Promise<Converted | null> {
  const askCustomer = useCustomerForSo();
  return async (header, convert) => {
    try {
      return await convert();
    } catch (error) {
      if (refusalOf(error).code !== 'customer_details_missing') throw error;
    }
    const customer = await askCustomer(header);
    return customer && convert(customer);
  };
}

function useCustomerForSo(): (header: CustomerHeader) => Promise<CustomerForSo | null> {
  const prompt = usePrompt();
  return async (header) => {
    const savedName = header.customerName.trim() || header.attention.trim();
    const savedPhone = (header.customerPhone ?? '').trim();
    const customerName = savedName || await prompt({
      title: 'Customer name', body: 'The sales order needs the customer. This quotation was saved without a name.',
      validate: (typed) => (typed.trim() ? null : 'Enter the customer name.'), confirmLabel: savedPhone ? 'Convert' : 'Next',
    });
    if (customerName === null) return null;
    const customerPhone = savedPhone || await prompt({
      title: `Phone for ${customerName.trim()}`, body: 'The sales order needs a phone number to reach the customer.',
      validate: (typed) => (customerPhoneForSo(typed) ? null : 'Enter a valid phone number.'), confirmLabel: 'Convert',
      renderField: ({ value, onChange }) => <PhoneInput className={inputCls} value={value} onChange={onChange} aria-label="Phone" />,
    });
    if (customerPhone === null) return null;
    return { customerName: customerName.trim(), customerPhone: customerPhoneForSo(customerPhone) ?? customerPhone };
  };
}
