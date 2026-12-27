/* A saved quotation asks only for its own SKUs (27 Dec 2026). The page used to download the whole SKU list (18,000, read
 * 1,000 at a time) just to group its lines by category. Pinned: the page asks for the codes on its lines and nothing
 * else, a line whose SKU was made inactive since still falls under its category, and the whole list is never asked for. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DocHeader, DocLine, QuotationView } from '../../lib/renovation/api';

const h = vi.hoisted(() => ({ view: null as unknown, asked: [] as string[] }));

/* The SKU master as the server holds it: RN-OLD was made inactive after the quotation was saved. */
const MASTER = [
  { id: 'p1', code: 'RN-HACK', name: 'Hacking', category: 'WORKS', category_group: 'WORKS', sub_category: null, status: 'ACTIVE' },
  { id: 'p2', code: 'RN-OLD', name: 'Old wardrobe', category: 'BUILTIN', category_group: 'BUILTIN', sub_category: null, status: 'INACTIVE' },
];
vi.mock('../../vendor/scm/lib/authed-fetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/authed-fetch')>()),
  authedFetch: (path: string) => {
    h.asked.push(path);
    if (!path.startsWith('/mfg-products')) return Promise.resolve({});
    const params = new URLSearchParams(path.split('?')[1] ?? '');
    const codes = params.getAll('code');
    const anyStatus = params.get('status') === 'all';
    return Promise.resolve({ products: MASTER.filter((p) => codes.includes(p.code) && (anyStatus || p.status === 'ACTIVE')) });
  },
}));
vi.mock('../../lib/renovation/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/renovation/api')>()),
  useQuotation: () => ({ data: h.view, error: null, isLoading: false }),
  useQuotationNumberInAddress: () => undefined,
  useBrands: () => ({ data: { brands: [] } }),
  useTerms: () => ({ data: { templates: [] } }),
}));
vi.mock('../../auth/AuthContext', () => ({ useAuth: () => ({ can: () => true, pageAccess: () => 'full', user: { id: 1 } }) }));
vi.mock('../../hooks/useStaffLookup', () => ({ useStaffLookup: () => ({ nameOf: () => 'Ali' }) }));
vi.mock('../../components/doc-attachments/DocAttachments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/doc-attachments/DocAttachments')>()),
  DocAttachments: () => null,
}));
vi.mock('./renovationQuotationChrome', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./renovationQuotationChrome')>()),
  QuotationActions: () => null,
  QuotationNotices: () => null,
}));

import { RenovationQuotationDetail } from './RenovationQuotationDetail';

const line = (itemCode: string, description: string): DocLine => ({
  kind: 'ITEM', room: 'Kitchen', itemCode, description, qty: 1, measure: null, measureUom: null, uom: 'UNIT', unitPriceSen: 10_000, listPriceSen: null,
  isFoc: false, supplyByOwner: false, highlight: 'NONE', supplierId: null, unitCostSen: 0, stageCode: null, pageBreakBefore: false, netSen: 10_000,
  discountType: null, discountValue: null,
} as unknown as DocLine);
const header: DocHeader = {
  printFormat: 'AMOUNT', attention: '', customerName: 'Mr Tan', building: 'Ava', unitNo: 'A-1', preparedBy: '', docDate: '2026-12-20',
  lastAmended: null, validUntil: null, intro: null, termsNote: '', termTemplateId: null, docDiscountSen: 0, docDiscountLabel: '', promoLines: [],
};
const view: QuotationView = {
  quotation: {
    id: 'q-1', quoteNo: 'QT-2612-0009', projectId: null, brandId: null, status: 'SENT', currentRev: 1, acceptedRev: null, convertedSoDocNo: null,
    lockedAt: null, templateId: null, version: 3, createdAt: '2026-12-20T00:00:00Z',
  },
  revisions: [{ revNo: 1, docNo: 'QT-2612-0009', frozenAt: null, createdAt: '2026-12-20T00:00:00Z' }],
  revision: {
    id: 'rev-1', revNo: 1, docNo: 'QT-2612-0009', frozenAt: null, header, instalments: [],
    sections: [{ heading: 'Kitchen', bandColor: null, lumpSumSen: null, pageBreakBefore: false, lines: [line('RN-HACK', 'Hack the wall'), line('RN-OLD', 'Wardrobe as quoted')] }],
    totals: { listSen: 20_000, netSen: 20_000, docDiscountSen: 0, finalSen: 20_000, totalDiscountSen: 0, overriddenLines: 0 },
  },
  editable: false,
} as QuotationView;

afterEach(() => { cleanup(); h.asked.length = 0; });

describe('a saved quotation reads only the SKUs on its own lines', () => {
  it('asks for its codes in any status, and an inactive SKU still falls under its category', async () => {
    h.view = view;
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/scm/renovation/quotations/q-1']}>
          <Routes><Route path="/scm/renovation/quotations/:id" element={<RenovationQuotationDetail />} /></Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // The lines show what the quotation saved, whatever the SKU master says now.
    expect(screen.getAllByText(/Wardrobe as quoted/).length).toBeGreaterThan(0);

    await vi.waitFor(() => expect(h.asked.some((path) => path.startsWith('/mfg-products'))).toBe(true));
    const skuReads = h.asked.filter((path) => path.startsWith('/mfg-products'));
    expect(skuReads).toHaveLength(1);
    const params = new URLSearchParams(skuReads[0]!.split('?')[1]);
    expect(params.getAll('code').sort()).toEqual(['RN-HACK', 'RN-OLD']);
    expect(params.get('status')).toBe('all');

    fireEvent.click(screen.getByRole('button', { name: 'By category' }));
    expect(await screen.findByText('Built-in')).toBeTruthy();
    expect(screen.getByText('Works')).toBeTruthy();
  });
});
