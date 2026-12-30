// An item delivered after it was counted: Confirm is refused, the person sees what moved, and only their answer sends it again.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ post: vi.fn(), ask: vi.fn(), notify: vi.fn() }));
vi.mock('../../vendor/scm/lib/stock-queries', async (importOriginal) => {
  const idle = { isPending: false, mutate: vi.fn() };
  /* One object for every render: the page loads its lines again whenever the data object changes. */
  const detail = {
    isPending: false, error: null, refetch: () => Promise.resolve(),
    data: {
      take: { id: 'st-1', take_no: 'STK-1', status: 'OPEN', warehouse_id: 'w1', scope_type: 'ALL', scope_value: null, take_date: '2026-12-30', notes: null, posted_at: null, cancelled_at: null, created_at: '2026-12-30T01:00:00Z', created_by: null, assignee_staff_id: null, assignee_staff_ids: [], blind: false, warehouse: { id: 'w1', code: 'MAIN', name: 'Main' } },
      lines: [{ id: 'l1', stock_take_id: 'st-1', item_code: 'CODY', product_name: 'Cody', variant_key: '', variant_label: null, system_qty: 9, counted_qty: 10, variance: 1, notes: null, created_at: '2026-12-30T01:00:00Z', est_unit_cost_sen: 1000 }],
      viewer: { isAssignee: false, canSupervise: false, blindActive: false },
    },
  };
  return {
    ...(await importOriginal<typeof import('../../vendor/scm/lib/stock-queries')>()),
    useStockTakeDetail: () => detail,
    useUpdateStockTakeLines: () => idle, useCancelStockTake: () => idle, useReverseStockTake: () => idle, useDeleteStockTake: () => idle,
    useUpdateStockTakeHeader: () => idle, useAddStockTakeLine: () => idle,
    usePostStockTake: () => ({ isPending: false, mutate: h.post }),
    useStockTakeBucketOptions: () => ({ data: [], isLoading: false }),
  };
});
vi.mock('../../hooks/useStaffLookup', () => ({ useStaffLookup: () => ({ actorNameOf: () => null }) }));
vi.mock('../../vendor/scm/lib/admin-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/admin-queries')>()), usePickableStaff: () => ({ data: [] }),
}));
vi.mock('../../vendor/scm/components/NotifyDialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/components/NotifyDialog')>()), useNotify: () => h.notify,
}));
vi.mock('../../vendor/scm/components/ConfirmDialog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/components/ConfirmDialog')>()), useConfirm: () => h.ask,
}));

import { StockTakeDetail } from './StockTakeDetail';

const refusal = Object.assign(new Error('Stock moved after it was counted: CODY (1 out, DO-1).'), {
  status: 409, body: JSON.stringify({ error: 'stock_moved_since_count', moved: [{ itemCode: 'CODY', movedQty: -1, docs: ['DO-1'] }] }),
});

function pressConfirm(stillRight: boolean) {
  h.ask.mockResolvedValueOnce(true).mockResolvedValueOnce(stillRight);
  h.post.mockImplementation((v: { acceptMoved?: boolean }, o: { onError: (e: unknown) => void }) => { if (!v.acceptMoved) o.onError(refusal); });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } })}>
      <MemoryRouter initialEntries={['/scm/stock-takes/st-1']}>
        <Routes><Route path="/scm/stock-takes/:id" element={<StockTakeDetail />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: /^Confirm$/ }));
}

afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe('Confirm when stock moved after the count', () => {
  test('names the item and its document; "still right" sends it with that answer', async () => {
    pressConfirm(true);
    await waitFor(() => expect(h.post).toHaveBeenCalledTimes(2));
    expect(h.ask.mock.calls[1]![0].body).toContain('CODY: 1 went out after the count (DO-1)');
    expect(h.post.mock.calls[0]![0]).toEqual({ id: 'st-1', acceptMoved: false });
    expect(h.post.mock.calls[1]![0]).toEqual({ id: 'st-1', acceptMoved: true });
  });

  test('"count again" sends nothing more', async () => {
    pressConfirm(false);
    await waitFor(() => expect(h.ask).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(h.post).toHaveBeenCalledTimes(1);
    expect(h.notify).not.toHaveBeenCalled();
  });
});
