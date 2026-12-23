import { useState } from 'react';
import { PhoneInput } from '../../vendor/scm/components/PhoneInput';
import { usePrompt } from '../../vendor/scm/components/PromptDialog';
import { customerGap } from './customerGap';
import { customerPhoneForSo } from './customerPhoneForSo';
import { Field, inputCls } from './shared';

export interface CustomerForSo { customerName: string; customerPhone: string }

export function useAskCustomer(): (saved: CustomerForSo, confirmLabel: string, options?: { canEditName: boolean }) => Promise<CustomerForSo | null> {
  const prompt = usePrompt();
  return async (saved, confirmLabel, { canEditName } = { canEditName: false }) => {
    const asksName = canEditName || !saved.customerName.trim();
    const asksPhone = !saved.customerPhone.trim();
    let typed = saved;
    const answer = await prompt({
      title: asksName && asksPhone ? 'Customer name and phone' : asksName ? 'Customer name' : `Phone for ${saved.customerName.trim()}`,
      body: 'The sales order needs this to reach the customer.',
      confirmLabel,
      validate: () => customerGap(typed.customerName, asksPhone ? typed.customerPhone : null),
      renderField: ({ onChange }) => (
        <CustomerFields saved={saved} asksName={asksName} asksPhone={asksPhone} onChange={(customer) => { typed = customer; onChange(customer.customerName); }} />
      ),
    });
    if (answer === null) return null;
    return {
      customerName: typed.customerName.trim(),
      customerPhone: asksPhone ? customerPhoneForSo(typed.customerPhone) ?? typed.customerPhone : saved.customerPhone.trim(),
    };
  };
}

function CustomerFields({ saved, asksName, asksPhone, onChange }: {
  saved: CustomerForSo; asksName: boolean; asksPhone: boolean; onChange: (customer: CustomerForSo) => void;
}) {
  const [customer, setCustomer] = useState(saved);
  const change = (patch: Partial<CustomerForSo>) => {
    const next = { ...customer, ...patch };
    setCustomer(next);
    onChange(next);
  };
  return (
    <div className="space-y-3">
      {asksName && (
        <Field label="Customer name">
          <input className={`${inputCls} w-full`} value={customer.customerName} onChange={(event) => change({ customerName: event.target.value })} />
        </Field>
      )}
      {asksPhone && (
        <div className="flex min-w-0 flex-col gap-1">
          <span className="text-[11.5px] font-semibold uppercase tracking-wide text-ink-muted">Phone</span>
          <PhoneInput className={inputCls} value={customer.customerPhone} onChange={(customerPhone) => change({ customerPhone })} aria-label="Phone" />
        </div>
      )}
    </div>
  );
}
