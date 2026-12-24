import { useMutation, useQueryClient } from '@tanstack/react-query';
import { authedFetch } from './authed-fetch';
import { serviceNotify } from './dialog-service';

export type HoldDocType = 'so' | 'po' | 'grn' | 'pi' | 'do' | 'pro';

type HoldDocSpec = {
  base: string;
  invalidate: string[];
  label: string;
};

const DOCS: Record<HoldDocType, HoldDocSpec> = {
  so:  { base: 'mfg-sales-orders',   label: 'sales order',           invalidate: ['mfg-sales-orders', 'mfg-sales-order-detail', 'so-detail'] },
  po:  { base: 'purchase-orders',    label: 'purchase order',        invalidate: ['mfg-purchase-orders', 'mfg-purchase-order-detail'] },
  pro: { base: 'production-orders', label: 'production order', invalidate: ['production-orders', 'production-order-detail'] },
  grn: { base: 'grns',               label: 'goods received note',   invalidate: ['grns', 'grn-detail'] },
  pi:  { base: 'purchase-invoices',  label: 'purchase invoice',      invalidate: ['purchase-invoices', 'purchase-invoice-detail'] },
  do:  { base: 'delivery-orders-mfg', label: 'delivery order',       invalidate: ['mfg-delivery-orders', 'mfg-delivery-order-detail'] },
};

export type HoldVars = {
  key: string;
  /** TRUE puts the marker on, FALSE takes it off. No default anywhere in this
   *  chain: a missing value is refused by the server (`on_hold_required`),
   *  because guessing either way turns one operator action into the other. */
  onHold: boolean;
  reason?: string | null;
};

export function useSetDocumentHold(docType: HoldDocType) {
  const qc = useQueryClient();
  const spec = DOCS[docType];
  return useMutation({
    mutationFn: ({ key, onHold, reason }: HoldVars) =>
      authedFetch(`/${spec.base}/${encodeURIComponent(key)}/hold`, {
        method: 'PATCH',
        body: JSON.stringify({ onHold, reason: reason ?? null }),
      }),
    onSuccess: (_data, vars) => {
      for (const k of spec.invalidate) void qc.invalidateQueries({ queryKey: [k] });
      void qc.invalidateQueries({ queryKey: [spec.invalidate[0], vars.key] });
    },
    onError: (err, vars) => {
      void serviceNotify({
        title: vars.onHold ? 'Could not put it on hold' : 'Could not take it off hold',
        body: err instanceof Error ? err.message : `Something went wrong with this ${spec.label}.`,
        tone: 'error',
      });
    },
  });
}
