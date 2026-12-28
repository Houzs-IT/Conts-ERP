/* Experience walk W3-21 / W3-29: an in-house PO offered "Transfer to Goods Received" (until a reload after Confirm),
 * and the receipt was refused three screens later. Its next-step slot now opens the production order, and Confirm
 * reads the production-order links again so the chip and the button change at once. */
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

const { authedFetch } = vi.hoisted(() => ({ authedFetch: vi.fn() }));
vi.mock('../../vendor/scm/lib/authed-fetch', async (orig) => ({ ...(await orig<typeof import('../../vendor/scm/lib/authed-fetch')>()), authedFetch }));

import { inHouseReceipt } from './inHousePo';
import { useConfirmPurchaseOrder } from '../../vendor/scm/lib/suppliers-queries';

const order = { id: 'pro-1', po_number: 'TC-PRO-2612-001', status: 'SUBMITTED' };

describe('how a PO is received', () => {
  it('an in-house PO with a production order is received through it', () => {
    expect(inHouseReceipt('INHOUSE', [order])).toEqual({ order });
  });
  it('while its links load, an in-house PO has no order to open yet (never a goods receipt)', () => {
    expect(inHouseReceipt('INHOUSE', undefined)).toEqual({ order: null });
  });
  it('a Built-in in-house PO (no production order) and any other supplier\'s PO take a goods receipt', () => {
    expect(inHouseReceipt('INHOUSE', [])).toBeNull();
    expect(inHouseReceipt('SUP-1', [order])).toBeNull();
    expect(inHouseReceipt(null, undefined)).toBeNull();
  });
});

describe('Confirm PO', () => {
  it('reads the production-order links again, so the order raised by Confirm shows without a reload', async () => {
    authedFetch.mockResolvedValue({ purchaseOrder: { id: 'po-1', status: 'SUBMITTED', submitted_at: '2026-12-26T00:00:00Z' } });
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const { result } = renderHook(() => useConfirmPurchaseOrder(), {
      wrapper: ({ children }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>,
    });
    result.current.mutate('po-1');
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(spy).toHaveBeenCalledWith({ queryKey: ['production-order-links'] });
  });
});
