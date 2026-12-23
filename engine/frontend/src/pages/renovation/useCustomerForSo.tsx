import { PhoneInput } from '../../vendor/scm/components/PhoneInput';
import { usePrompt } from '../../vendor/scm/components/PromptDialog';
import type { DocHeader } from '../../lib/renovation/api';
import { customerPhoneForSo } from './customerPhoneForSo';
import { inputCls } from './shared';

export interface CustomerForSo { customerName: string; customerPhone: string }

export function useCustomerForSo(): (header: Pick<DocHeader, 'attention' | 'customerName' | 'customerPhone'>) => Promise<CustomerForSo | null> {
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
