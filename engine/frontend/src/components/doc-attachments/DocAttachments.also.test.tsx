/* A line's paperclip also shows files kept on another document (finance, 23 Dec 2026: the AP invoice a voucher pays):
   counted, view only, and read from the document that keeps them. */
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test, vi } from 'vitest';

const { fetchBlobUrl } = vi.hoisted(() => ({ fetchBlobUrl: vi.fn(async () => 'blob:x') }));
vi.mock('../../api/client', () => ({ api: { fetchBlobUrl } }));
vi.mock('../../vendor/scm/components/ConfirmDialog', () => ({ useConfirm: () => async () => true }));
vi.mock('./docAttachmentsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./docAttachmentsApi')>()),
  listDocFiles: async () => ({ ready: true, files: [], lines: [{ id: 'l1', lineNo: 1, sku: '', description: 'Settle 1 invoice(s)', files: [] }] }),
}));
import { LineFilesButton } from './DocAttachments';
import type { DocFile } from './docAttachmentsApi';

const bill: DocFile = {
  id: 'ev-f1', name: 'Invoice page 10.jpg', mime: 'image/jpeg', kind: 'image', size: 10, caption: '', source: 'evidence', by: null,
  at: '2026-12-22T00:00:00Z', lineId: null, readOnly: true, from: 'AP invoice TC-API-2612-084', home: { type: 'ap_invoice', id: 'api-1' },
};

test('the bill\'s file is counted, shown view only, and read from its AP invoice', async () => {
  render(<QueryClientProvider client={new QueryClient()}><LineFilesButton docType="payment_voucher" docId="pv-1" lineId="l1" also={[bill]} /></QueryClientProvider>);
  fireEvent.click(await screen.findByLabelText('Photos and files for Line 1 · Settle 1 invoice(s) (1)'));
  expect(await screen.findByText('From AP invoice TC-API-2612-084')).toBeTruthy();
  expect(screen.queryByLabelText('Remove Invoice page 10.jpg')).toBeNull();
  expect(fetchBlobUrl).toHaveBeenCalledWith('/api/scm/ap-invoices/api-1/attachments/ev-f1', 'image/jpeg');
});
