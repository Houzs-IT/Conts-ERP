/* Edit lines on a purchase invoice (chew, 2 Dec 2026: 我要什么阶段都可以改): only the lines that changed are saved,
   each with only what changed — never an amount. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';

const { saveItem } = vi.hoisted(() => ({ saveItem: vi.fn(async (_b: Record<string, unknown>) => ({ ok: true })) }));
vi.mock('../../vendor/scm/lib/purchase-invoice-queries', () => ({ useUpdatePurchaseInvoiceItem: () => ({ mutateAsync: saveItem, isPending: false }) }));
vi.mock('../../vendor/scm/lib/accounting-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/accounting-queries')>()),
  useAccounts: () => ({ data: { accounts: [
    { account_code: '500-0001', account_name: 'PURCHASE - TILES', account_type: 'EXPENSE', parent_code: null, is_active: true, acc_money: false },
  ] }, isLoading: false }),
}));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => vi.fn() }));

import { PiLinesEditDialog } from './PiLinesEditDialog';

describe('PiLinesEditDialog', () => {
  test('saves only the changed line, with only its description', async () => {
    const onClose = vi.fn();
    render(<PiLinesEditDialog piId="pi-1" currency="MYR" onClose={onClose} items={[
      { id: 'it-1', item_code: 'TILE-60', description: 'Tiles', account_code: null, line_total_sen: 10000 },
      { id: 'it-2', item_code: 'PAINT', description: 'Paint', account_code: null, line_total_sen: 5000 },
    ]} />);
    fireEvent.change(screen.getByLabelText('Line 2 description'), { target: { value: 'Paint, white' } });
    fireEvent.click(screen.getByText('Save lines'));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveItem).toHaveBeenCalledTimes(1);
    expect(saveItem.mock.calls[0]![0]).toEqual({ id: 'pi-1', itemId: 'it-2', description: 'Paint, white' });
  });
});
