/* Experience walk W4-18: "ACC-HKA-LONG" (the SKU is ACC-HKA-LONGPILLOW) was accepted by New stock adjustment, saved,
 * and the piece went to a code no screen shows. The form now says "ACC-HKA-LONG is not a SKU. Pick one from the list."
 * under the box once the person leaves it, and Save stays off; the server refuses it too. Mounts the real form with
 * only its data hooks faked. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../vendor/scm/lib/inventory-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/inventory-queries')>()),
  useWarehouses: () => ({ data: [{ id: 'wh-1', code: 'KL', name: 'KL warehouse', is_default: true }], isLoading: false }),
}));
vi.mock('../../vendor/scm/lib/stock-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/stock-queries')>()),
  useStockAdjustment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateStockAdjustment: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useStockAdjustmentDoc: () => ({ data: undefined, isLoading: false }),
  useInventoryProductBreakdown: () => ({ data: { balances: [] }, isLoading: false }),
  useInventoryBuckets: () => ({ data: [], isLoading: false }),
}));
vi.mock('../../vendor/scm/lib/mfg-products-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/mfg-products-queries')>()),
  useMfgProducts: () => ({ data: [{ id: 'p1', code: 'ACC-HKA-LONGPILLOW', name: 'Long pillow', category: 'ACCESSORY' }], isLoading: false }),
  useMaintenanceConfig: () => ({ data: undefined }),
  useSpecialAddons: () => ({ data: [] }),
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ user: { id: 1, permissions: [] } }) }));
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => vi.fn(async () => true) }));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => vi.fn() }));

import { StockAdjustmentNew, isNotASku } from './StockAdjustmentNew';

afterEach(cleanup);

const open = () => render(<MemoryRouter><StockAdjustmentNew /></MemoryRouter>);
const saveButton = () => screen.getByRole('button', { name: /Save Adjustment/ }) as HTMLButtonElement;

describe('a stock adjustment takes only SKUs', () => {
  it('a code that is not a SKU is named under the box once the person leaves it, and Save stays off', () => {
    open();
    fireEvent.change(screen.getByDisplayValue('— Pick a warehouse —'), { target: { value: 'wh-1' } });
    const box = screen.getByPlaceholderText('Type or pick a SKU code…');
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'ACC-HKA-LONG' } });
    fireEvent.change(screen.getByLabelText('Qty for ACC-HKA-LONG'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Reason for ACC-HKA-LONG'), { target: { value: 'FOUND' } });
    /* Not while still typing. */
    expect(screen.queryByText('ACC-HKA-LONG is not a SKU. Pick one from the list.')).toBeNull();
    fireEvent.blur(box);
    expect(screen.getByRole('alert').textContent).toBe('ACC-HKA-LONG is not a SKU. Pick one from the list.');
    expect(saveButton().disabled).toBe(true);
    /* The real SKU: the sentence goes and Save comes on (warehouse, qty and reason are filled). */
    fireEvent.change(box, { target: { value: 'ACC-HKA-LONGPILLOW' } });
    fireEvent.change(screen.getByLabelText('Qty for ACC-HKA-LONGPILLOW'), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText('Reason for ACC-HKA-LONGPILLOW'), { target: { value: 'FOUND' } });
    expect(screen.queryByText(/is not a SKU/)).toBeNull();
    expect(saveButton().disabled).toBe(false);
  });

  it('a saved line keeps its own code even if it is no longer a SKU; a new or changed one must be one', () => {
    const skus = new Set(['ACC-HKA-LONGPILLOW']);
    expect(isNotASku({ itemCode: 'ACC-HKA-LONG', storedKey: false }, skus)).toBe(true);
    expect(isNotASku({ itemCode: 'ACC-HKA-LONG', storedKey: true }, skus)).toBe(false);
    expect(isNotASku({ itemCode: ' ACC-HKA-LONGPILLOW ', storedKey: false }, skus)).toBe(false);
    expect(isNotASku({ itemCode: '', storedKey: false }, skus)).toBe(false);
    /* The list not loaded yet says nothing. */
    expect(isNotASku({ itemCode: 'ACC-HKA-LONG', storedKey: false }, null)).toBe(false);
  });
});
