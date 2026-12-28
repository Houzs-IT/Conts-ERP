import type { ConfirmOpts } from '../../../vendor/scm/components/ConfirmDialog';

export const deactivateSkuConfirm = (skuLabel: string): ConfirmOpts => ({
  title: `Make ${skuLabel} inactive?`,
  body: 'Hidden when picking items for new orders. Existing documents do not change, and you can make it active again any time.',
  confirmLabel: 'Make inactive',
});
