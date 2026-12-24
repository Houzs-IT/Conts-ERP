import { useState } from 'react';
import { PhoneInput } from '../../vendor/scm/components/PhoneInput';
import { usePrompt } from '../../vendor/scm/components/PromptDialog';
import { customerGap } from './customerGap';
import { customerPhoneForSo } from './customerPhoneForSo';
import { DeliveryAddressFields } from './DeliveryAddressFields';
import { deliveryAddressGap, type DeliveryAddress } from './deliveryAddressGap';
import { Field, inputCls } from './shared';

export interface CustomerForSo { customerName: string; customerPhone: string; deliveryAddress?: DeliveryAddress }

function titleFor(asksName: boolean, asksPhone: boolean, asksAddress: boolean, customerName: string): string {
  if (asksAddress) return asksName || asksPhone ? 'Customer and delivery address' : 'Delivery address';
  if (asksName) return asksPhone ? 'Customer name and phone' : 'Customer name';
  return `Phone for ${customerName.trim()}`;
}

export function useAskCustomer(): (saved: CustomerForSo, confirmLabel: string, options?: { canEditName: boolean }) => Promise<CustomerForSo | null> {
  const prompt = usePrompt();
  return async (saved, confirmLabel, { canEditName } = { canEditName: false }) => {
    const asksName = canEditName || !saved.customerName.trim();
    const asksPhone = !saved.customerPhone.trim();
    const asksAddress = saved.deliveryAddress !== undefined;
    let typed = saved;
    const answer = await prompt({
      title: titleFor(asksName, asksPhone, asksAddress, saved.customerName),
      body: asksAddress ? 'The sales order needs the full delivery address.' : 'The sales order needs this to reach the customer.',
      confirmLabel,
      validate: () => [
        customerGap(asksName ? typed.customerName : saved.customerName, asksPhone ? typed.customerPhone : null),
        typed.deliveryAddress ? deliveryAddressGap(typed.deliveryAddress) : null,
      ].filter(Boolean).join(' ') || null,
      renderField: ({ onChange }) => (
        <CustomerFields saved={saved} asksName={asksName} asksPhone={asksPhone} onChange={(customer) => { typed = customer; onChange(customer.customerName); }} />
      ),
    });
    if (answer === null) return null;
    return {
      customerName: typed.customerName.trim(),
      customerPhone: asksPhone ? customerPhoneForSo(typed.customerPhone) ?? typed.customerPhone : saved.customerPhone.trim(),
      ...(typed.deliveryAddress ? { deliveryAddress: typed.deliveryAddress } : {}),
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
      {customer.deliveryAddress && (
        <DeliveryAddressFields address={customer.deliveryAddress} onChange={(deliveryAddress) => change({ deliveryAddress })} />
      )}
    </div>
  );
}
