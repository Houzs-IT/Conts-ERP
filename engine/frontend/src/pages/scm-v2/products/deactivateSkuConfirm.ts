import type { ConfirmOpts } from '../../../vendor/scm/components/ConfirmDialog';

export const deactivateSkuConfirm = (skuLabel: string): ConfirmOpts => ({
  title: `Deactivate ${skuLabel}?`,
  body: 'Hidden when picking items for new orders. Existing documents do not change, and you can activate again any time.',
  confirmLabel: 'Deactivate',
});
