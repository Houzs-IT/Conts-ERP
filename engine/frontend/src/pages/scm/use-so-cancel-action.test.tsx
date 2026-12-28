import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const prompt = vi.fn(async (_opts: unknown): Promise<string | null> => '  Customer cancelled the order ');
vi.mock('../../vendor/scm/components/PromptDialog', () => ({ usePrompt: () => prompt }));
const confirm = vi.fn(async (_opts: unknown): Promise<boolean> => true);
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => confirm }));
const notify = vi.fn(async (_opts: unknown) => undefined);
vi.mock('../../vendor/scm/lib/dialog-service', () => ({ serviceNotify: (opts: unknown) => notify(opts) }));
const mutateAsync = vi.fn(async (_vars: unknown) => ({}));
vi.mock('../../vendor/scm/lib/sales-order-queries', () => ({
  useUpdateMfgSalesOrderStatus: () => ({ mutateAsync, isPending: false }),
}));

const { useSoCancelAction, soCancelPrompt, MIN_SO_CANCEL_REASON } = await import('./use-so-cancel-action');

beforeEach(() => { prompt.mockClear(); confirm.mockClear(); notify.mockClear(); mutateAsync.mockClear(); });

describe('useSoCancelAction', () => {
  it('asks for the reason, cancels at once with it, and says it is cancelled', async () => {
    const { result } = renderHook(() => useSoCancelAction());
    expect(await result.current.cancelSo('SO-1', 'CONFIRMED')).toBe(true);
    expect(prompt).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cancel SO-1?', multiline: true, confirmLabel: 'Cancel order' }));
    expect(mutateAsync).toHaveBeenCalledWith({ docNo: 'SO-1', status: 'CANCELLED', expectedStatus: 'CONFIRMED', reason: 'Customer cancelled the order' });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'SO-1 cancelled' }));
  });

  it('does nothing when the prompt is dismissed', async () => {
    prompt.mockResolvedValueOnce(null);
    const { result } = renderHook(() => useSoCancelAction());
    expect(await result.current.cancelSo('SO-1', null)).toBe(false);
    expect(mutateAsync).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('a draft is cancelled on a plain confirm, with no reason asked', async () => {
    const { result } = renderHook(() => useSoCancelAction());
    expect(await result.current.cancelSo('SO-2', 'DRAFT')).toBe(true);
    expect(prompt).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Cancel draft SO-2?' }));
    expect(mutateAsync).toHaveBeenCalledWith({ docNo: 'SO-2', status: 'CANCELLED', expectedStatus: 'DRAFT', reason: undefined });
  });

  it('answers false when the server refuses and does not claim it was cancelled', async () => {
    mutateAsync.mockRejectedValueOnce(new Error('reason_required'));
    const { result } = renderHook(() => useSoCancelAction());
    expect(await result.current.cancelSo('SO-1', 'CONFIRMED')).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it('the prompt refuses a reason under the floor and says no approval is needed', () => {
    const cancelPrompt = soCancelPrompt('SO-9');
    expect(cancelPrompt.validate('x'.repeat(MIN_SO_CANCEL_REASON - 1))).not.toBeNull();
    expect(cancelPrompt.validate('x'.repeat(MIN_SO_CANCEL_REASON))).toBeNull();
    expect(cancelPrompt.body).toContain('no approval is needed');
  });
});
