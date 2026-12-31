import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocHeader, QuotationStatus, QuotationView } from '../../lib/renovation/api';

const h = vi.hoisted(() => ({
  view: undefined as unknown, sent: [] as Array<{ path: string; method: string; body: unknown }>,
  asked: [] as Array<{ title: string }>, answer: true,
}));

vi.mock('../../vendor/scm/lib/dialog-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/dialog-service')>()),
  serviceConfirm: (opts: { title: string }) => { h.asked.push(opts); return Promise.resolve(h.answer); },
}));
vi.mock('../../lib/renovation/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/renovation/api')>()),
  useQuotation: () => ({ data: h.view, error: null, isLoading: false }),
  useQuotationNumberInAddress: () => undefined,
  useBrands: () => ({ data: { brands: [] } }),
  useTerms: () => ({ data: { templates: [] } }),
  renoSend: (path: string, method: string, body: unknown) => { h.sent.push({ path, method, body }); return Promise.resolve({ status: 'SENT', version: 4 }); },
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true, pageAccess: () => 'full', user: { id: 1 } }) }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), warning: vi.fn(), error: vi.fn() }) }));
vi.mock('./DocEditor', () => ({ DocEditor: () => null }));
vi.mock('./renovationPackagePick', () => ({ PackageConfirmDialog: () => null, SaveAsPackageDialog: () => null }));
vi.mock('../../components/doc-attachments/DocAttachments', () => ({ DocAttachments: () => null }));
vi.mock('../projects/renovation/customerPropertyApi', () => ({ soInfoApi: { project: vi.fn() }, useSoInfoLists: () => ({ data: { ready: false } }) }));
vi.mock('./DocParts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./DocParts')>()),
  HeaderForm: () => null, InstalmentEditor: () => null, TotalsCard: () => null,
}));
vi.mock('./QuotationCustomerCard', () => ({ QuotationCustomerCard: () => null }));
vi.mock('../../lib/renovation/renovationFormDraft', () => ({ useRenovationDraft: () => ({ offered: null, stale: false, answer: vi.fn(), clear: vi.fn() }) }));
vi.mock('../scm/renovationQuotationPrint', () => ({ QuotationSoPrint: () => null }));

import { PromptProvider } from '../../vendor/scm/components/PromptDialog';
import { QuotationEditor } from './QuotationEditor';

const header: DocHeader = {
  printFormat: 'AMOUNT', attention: '', customerName: 'Mr Tan', building: 'Ava', unitNo: 'A-1', preparedBy: '', docDate: '2026-12-20',
  lastAmended: null, validUntil: null, intro: null, termsNote: '', termTemplateId: null, docDiscountSen: 0, docDiscountLabel: '', promoLines: [],
};
const viewOf = (status: QuotationStatus, cancellation: QuotationView['cancellation'] = null): QuotationView => ({
  quotation: {
    id: 'q-1', quoteNo: 'QT-2612-005', projectId: null, brandId: null, status, currentRev: 1, acceptedRev: null, convertedSoDocNo: null,
    lockedAt: null, templateId: null, version: 3, createdAt: '2026-12-20T00:00:00Z',
  },
  revisions: [{ revNo: 1, docNo: 'QT-2612-005', frozenAt: null, createdAt: '2026-12-20T00:00:00Z' }],
  revision: {
    id: 'rev-1', revNo: 1, docNo: 'QT-2612-005', frozenAt: null, header, sections: [], instalments: [],
    totals: { listSen: 0, netSen: 0, docDiscountSen: 0, finalSen: 0, totalDiscountSen: 0, overriddenLines: 0 },
  },
  editable: false,
  cancellation,
});

const show = (view: QuotationView) => {
  h.view = view;
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PromptProvider><QuotationEditor /></PromptProvider></MemoryRouter></QueryClientProvider>);
};

afterEach(() => { cleanup(); h.view = undefined; h.sent.length = 0; h.asked.length = 0; h.answer = true; });

describe('the phone quotation screen, cancelled', () => {
  it('says who cancelled it, on which day and why, and that it can be restored', async () => {
    show(viewOf('CANCELLED', { by: 'Lee Wei Siang', on: '2026-12-26', reason: 'made by mistake' }));
    expect(await screen.findByText('Cancelled by Lee Wei Siang on 26/12/2026: made by mistake. It keeps its number, and Restore quotation puts it back as it was.')).toBeTruthy();
    expect(screen.queryByText(/start a new revision/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel quotation' })).toBeNull();
  });

  it('shows no banner on a quotation that is not cancelled', async () => {
    show(viewOf('SENT'));
    expect(await screen.findByRole('button', { name: 'Cancel quotation' })).toBeTruthy();
    expect(screen.queryByText(/It keeps its number/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Restore quotation' })).toBeNull();
  });

  it('offers Cancel and Mark rejected, and no Delete, on a draft with no project', async () => {
    show(viewOf('DRAFT'));
    expect(await screen.findByRole('button', { name: 'Cancel quotation' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mark rejected' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull();
  });

  it('rejects only with a reason', async () => {
    show(viewOf('SENT'));
    fireEvent.click(await screen.findByRole('button', { name: 'Mark rejected' }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject quotation QT-2612-005?' });
    const confirm = () => fireEvent.click(within(dialog).getByRole('button', { name: 'Mark rejected' }));
    confirm();
    expect(within(dialog).getByRole('alert').textContent).toBe('Enter a reason.');
    expect(h.sent).toHaveLength(0);
    fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Price too high' } });
    confirm();
    await waitFor(() => expect(h.sent).toEqual([
      { path: '/quotations/q-1/status', method: 'POST', body: { status: 'REJECTED', version: 3, reason: 'Price too high' } },
    ]));
  });

  it('shows the rejected notice with its reason in place of the generic line', async () => {
    show({ ...viewOf('REJECTED'), rejection: { by: 'Lee Wei Siang', on: '2026-12-26', reason: 'price too high' } });
    expect(await screen.findByText('Rejected by Lee Wei Siang on 26/12/2026: price too high. Start a new revision to change it.')).toBeTruthy();
    expect(screen.queryByText(/This revision is/)).toBeNull();
  });

  it('offers Restore, asks first, and sends the restore', async () => {
    show(viewOf('CANCELLED'));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore quotation' }));
    await waitFor(() => expect(h.sent).toHaveLength(1));
    expect(h.asked.at(0)?.title).toBe('Restore quotation QT-2612-005?');
    expect(h.sent[0]).toEqual({ path: '/quotations/q-1/restore', method: 'POST', body: { version: 3 } });
  });

  it('saying no to the question sends nothing', async () => {
    h.answer = false;
    show(viewOf('CANCELLED'));
    fireEvent.click(await screen.findByRole('button', { name: 'Restore quotation' }));
    await waitFor(() => expect(h.asked).toHaveLength(1));
    expect(h.sent).toHaveLength(0);
  });
});
