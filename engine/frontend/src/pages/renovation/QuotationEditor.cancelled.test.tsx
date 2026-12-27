/* The phone's quotation screen shows the same banner on a cancelled quotation as the page and the quick view: who
 * cancelled it, on which day and why, from its audit row. The editor's heavy parts are stubbed; the banner is real. */
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocHeader, QuotationStatus, QuotationView } from '../../lib/renovation/api';

const h = vi.hoisted(() => ({ view: undefined as unknown }));

vi.mock('../../lib/renovation/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/renovation/api')>()),
  useQuotation: () => ({ data: h.view, error: null, isLoading: false }),
  useQuotationNumberInAddress: () => undefined,
  useBrands: () => ({ data: { brands: [] } }),
  useTerms: () => ({ data: { templates: [] } }),
  renoSend: vi.fn(),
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
vi.mock('../scm-v2/renovationQuotationPrint', () => ({ QuotationSoPrint: () => null }));

import { PromptProvider } from '../../vendor/scm/components/PromptDialog';
import { QuotationEditor } from './QuotationEditor';

const header: DocHeader = {
  printFormat: 'AMOUNT', attention: '', customerName: 'Mr Tango', building: 'Ava', unitNo: 'A-1', preparedBy: '', docDate: '2026-12-20',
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

afterEach(() => { cleanup(); h.view = undefined; });

describe('the phone quotation screen, cancelled', () => {
  it('says who cancelled it, on which day and why', async () => {
    show(viewOf('CANCELLED', { by: 'Lee Wei Siang', on: '2026-12-26', reason: 'made by mistake' }));
    expect(await screen.findByText('Cancelled by Lee Wei Siang on 26/12/2026: made by mistake. It keeps its number and can no longer be sent, accepted or revised.')).toBeTruthy();
    expect(screen.queryByText(/start a new revision/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Cancel quotation' })).toBeNull();
  });

  it('shows no banner on a quotation that is not cancelled', async () => {
    show(viewOf('SENT'));
    expect(await screen.findByRole('button', { name: 'Cancel quotation' })).toBeTruthy();
    expect(screen.queryByText(/It keeps its number and can no longer be sent/)).toBeNull();
  });
});
