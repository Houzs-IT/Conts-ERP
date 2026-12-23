import { usePrompt } from '../../vendor/scm/components/PromptDialog';
import { normalizePhone } from '../../vendor/shared/phone';
import type { DocHeader } from '../../lib/renovation/api';

export interface CustomerForSo { customerName: string; customerPhone: string }

export function useCustomerForSo(): (header: Pick<DocHeader, 'attention' | 'customerName' | 'customerPhone'>) => Promise<CustomerForSo | null> {
  const prompt = usePrompt();
  return async (header) => {
    const savedName = header.customerName.trim() || header.attention.trim();
    const customerName = savedName || await prompt({
      title: 'Customer name', body: 'The sales order needs the customer. This quotation was saved without a name.',
      validate: (typed) => (typed.trim() ? null : 'Enter the customer name.'), confirmLabel: header.customerPhone?.trim() ? 'Convert' : 'Next',
    });
    if (customerName === null) return null;
    const customerPhone = (header.customerPhone ?? '').trim() || await prompt({
      title: `Phone for ${customerName.trim()}`, body: 'The sales order needs a phone number to reach the customer.',
      validate: (typed) => (normalizePhone(typed) ? null : 'Enter a valid phone number.'), confirmLabel: 'Convert',
    });
    if (customerPhone === null) return null;
    return { customerName: customerName.trim(), customerPhone: normalizePhone(customerPhone) || customerPhone };
  };
}
