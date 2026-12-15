/* The card an open cancellation request shows on the document (owner
 * 2026-09-08): what it says, who sees which button, and that the second
 * signature runs the page's OWN cancel rather than one of its own. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = import('../lib/document-cancel-queries').CancelRequestRow;
let open: Row | null = null;
let viewer = { id: 51, perms: [] as string[] };

const approveAsync = vi.fn(async (_v: unknown) => ({ request: {}, execute: false }));
const rejectAsync = vi.fn(async (_v: unknown) => ({ request: {} }));
const withdrawAsync = vi.fn(async (_v: unknown) => ({ request: {} }));
const confirm = vi.fn(async (_o: unknown) => true);
const prompt = vi.fn(async (_o: unknown): Promise<string | null> => 'Production has already started');
const notify = vi.fn(async (_o: unknown) => undefined);

vi.mock('../lib/document-cancel-queries', async (orig) => ({
  ...(await orig<typeof import('../lib/document-cancel-queries')>()),
  useCancelRequest: () => ({ data: { open, history: open ? [open] : [], needsApproval: true } }),
  useApproveCancelRequest: () => ({ mutateAsync: approveAsync, isPending: false }),
  useRejectCancelRequest: () => ({ mutateAsync: rejectAsync, isPending: false }),
  useWithdrawCancelRequest: () => ({ mutateAsync: withdrawAsync, isPending: false }),
}));
vi.mock('../../../auth/AuthContext', () => ({
  useAuth: () => ({ user: { id: viewer.id }, can: (p: string) => viewer.perms.includes('*') || viewer.perms.includes(p) }),
}));
vi.mock('./ConfirmDialog', () => ({ useConfirm: () => confirm }));
vi.mock('./PromptDialog', () => ({ usePrompt: () => prompt }));
vi.mock('../lib/dialog-service', () => ({ serviceNotify: (o: unknown) => notify(o) }));

const { CancelRequestPanel } = await import('./CancelRequestPanel');

const row = (over: Partial<Row> = {}): Row => ({
  id: 'r1', company_id: 1, doc_type: 'SO', doc_key: 'SO-1', doc_number: 'SO-1', doc_status_at_request: 'CONFIRMED',
  status: 'REQUESTED', reason: 'Customer cancelled the order', requested_by: 11, requested_by_name: 'Amy', requested_at: '2026-09-08T01:00:00Z',
  l1_by: null, l1_by_name: null, l1_at: null, l2_by: null, l2_by_name: null, l2_at: null,
  rejected_by: null, rejected_by_name: null, rejected_at: null, reject_reason: null, executed_by: null, executed_at: null,
  ...over,
});

const mount = (onExecute = vi.fn()) => {
  render(<CancelRequestPanel docType="so" docKey="SO-1" docNumber="SO-1" onExecute={onExecute} />);
  return onExecute;
};

beforeEach(() => {
  open = row();
  viewer = { id: 51, perms: [] };
  approveAsync.mockClear(); rejectAsync.mockClear(); withdrawAsync.mockClear(); confirm.mockClear(); prompt.mockClear(); notify.mockClear();
});

describe('CancelRequestPanel', () => {
  it('renders nothing when the document has no open request', () => {
    open = null;
    mount();
    expect(screen.queryByTestId('cancel-request-panel')).toBeNull();
  });

  it('says what a leftover request is waiting on and why', () => {
    mount();
    expect(screen.getByText('Cancellation requested')).toBeTruthy();
    expect(screen.getByText('Waiting for approval (0 of 0)')).toBeTruthy();
    expect(screen.getByText(/Customer cancelled the order/)).toBeTruthy();
    expect(screen.getByText(/Raised by Amy/)).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a sales order has no approval step, so no desk is offered Approve or Reject', () => {
    viewer = { id: 31, perms: ['*'] };
    mount();
    expect(screen.queryByText(/Approve/)).toBeNull();
    expect(screen.queryByText('Reject')).toBeNull();
  });

  it('the requester may withdraw a leftover request', async () => {
    viewer = { id: 11, perms: [] };
    mount();
    fireEvent.click(screen.getByText('Withdraw request'));
    await waitFor(() => expect(withdrawAsync).toHaveBeenCalledWith({ key: 'SO-1' }));
    expect(screen.queryByText('Reject')).toBeNull();
  });

  it('an APPROVED request offers Cancel now to retry the page\'s cancel', () => {
    open = row({ status: 'APPROVED', l1_by: 21, l2_by: 31 });
    const onExecute = mount();
    fireEvent.click(screen.getByText('Cancel now'));
    expect(onExecute).toHaveBeenCalledTimes(1);
  });
});
