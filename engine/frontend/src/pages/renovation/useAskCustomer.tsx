import { useState } from 'react';
import { usePrompt } from '../../vendor/scm/components/PromptDialog';
import { DeliveryAddressFields } from './DeliveryAddressFields';
import { deliveryAddressGap, type DeliveryAddress } from './deliveryAddressGap';
import { Field, inputCls } from './shared';

export interface CustomerForSo { customerName: string; customerPhone: string; unitNo?: string; deliveryAddress?: DeliveryAddress }

interface AskedFields { asksName: boolean; asksUnit: boolean; asksAddress: boolean }

function titleFor({ asksName, asksUnit, asksAddress }: AskedFields): string {
  if (asksAddress) return asksName ? 'Customer and delivery address' : 'Delivery address';
  if (asksUnit) return asksName ? 'Customer and Unit No.' : 'Unit No.';
  return 'Customer name';
}

function reasonFor({ asksUnit, asksAddress }: AskedFields): string {
  const needed = [asksUnit ? 'the Unit No.' : '', asksAddress ? 'the full delivery address' : ''].filter(Boolean).join(' and ');
  return needed ? `The sales order needs ${needed}.` : 'The sales order needs this to reach the customer.';
}

/** Asks for what the order still needs. Never the phone: an order may be saved without one (finance, 30 Dec 2026). */
export function useAskCustomer(): (saved: CustomerForSo, confirmLabel: string, options?: { canEditName: boolean }) => Promise<CustomerForSo | null> {
  const prompt = usePrompt();
  return async (saved, confirmLabel, { canEditName } = { canEditName: false }) => {
    const asksName = canEditName || !saved.customerName.trim();
    const asked = { asksName, asksUnit: saved.unitNo !== undefined, asksAddress: saved.deliveryAddress !== undefined };
    let typed = saved;
    const answer = await prompt({
      title: titleFor(asked),
      body: reasonFor(asked),
      confirmLabel,
      validate: () => [
        (asksName ? typed : saved).customerName.trim() ? null : 'Enter the customer name.',
        typed.unitNo !== undefined && !typed.unitNo.trim() ? 'Enter the unit.' : null,
        typed.deliveryAddress ? deliveryAddressGap(typed.deliveryAddress) : null,
      ].filter(Boolean).join(' ') || null,
      renderField: ({ onChange }) => (
        <CustomerFields saved={saved} asksName={asksName} onChange={(customer) => { typed = customer; onChange(customer.customerName); }} />
      ),
    });
    if (answer === null) return null;
    return {
      customerName: typed.customerName.trim(),
      customerPhone: saved.customerPhone.trim(),
      ...(typed.unitNo !== undefined ? { unitNo: typed.unitNo.trim() } : {}),
      ...(typed.deliveryAddress ? { deliveryAddress: typed.deliveryAddress } : {}),
    };
  };
}

function CustomerFields({ saved, asksName, onChange }: {
  saved: CustomerForSo; asksName: boolean; onChange: (customer: CustomerForSo) => void;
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
      {customer.unitNo !== undefined && (
        <Field label="Unit No.">
          <input className={`${inputCls} w-full`} value={customer.unitNo} onChange={(event) => change({ unitNo: event.target.value })} />
        </Field>
      )}
      {customer.deliveryAddress && (
        <DeliveryAddressFields address={customer.deliveryAddress} onChange={(deliveryAddress) => change({ deliveryAddress })} />
      )}
    </div>
  );
}
