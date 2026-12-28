import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { MrpResponse } from '../../vendor/scm/lib/mrp-queries';

const EMPTY_TOTALS = {
  skuCount: 0, shortageSkuCount: 0, shortageUnits: 0,
  sofaSetCount: 0, sofaSetShortageCount: 0,
};

const response = (undated: MrpResponse['undated'], skus: MrpResponse['skus'] = []): MrpResponse => ({
  asOf: '2026-08-16T00:00:00Z',
  categories: [], warehouses: [], skus, sofaSets: [],
  undated,
  totals: EMPTY_TOTALS,
});

const line = (soItemId: string, docNo: string, deliveryDate: string | null): MrpResponse['skus'][number]['lines'][number] => ({
  soItemId, soDocNo: docNo,
  debtorName: 'Beta', customerState: null,
  soDate: '2026-07-01', deliveryDate, processingDate: null, orderByDate: null,
  qty: 5, source: 'shortage', poNumber: null, poEta: null, shortageQty: 5,
  poSupplierId: null, poSupplierName: null,
});

const bedframeSku = (): MrpResponse['skus'] => [{
  warehouseId: null, warehouseCode: null, warehouseName: null,
  itemCode: 'BF-TEST', variantKey: 'BF-TEST', variantLabel: 'Oak',
  description: 'Test bedframe', category: 'BEDFRAME',
  qtyNeeded: 10, stock: 0, poOutstanding: 0, shortage: 10,
  mainSupplierCode: null, mainSupplierName: null, suppliers: [],
  lines: [line('si-dated', 'SO-DATED', '2026-12-01'), line('si-undated', 'SO-UNDATED', null)],
}];

let mrpData: MrpResponse = response({ lines: 0, shortageUnits: 0, sofaSets: 0, sofaShortageUnits: 0, hidden: true });
let lastIncludeUndated: boolean | undefined;

vi.mock('../../vendor/scm/lib/renovation-catalog-queries', () => ({ useRenovationCatalog: () => ({ query: { data: undefined }, groups: [] }) }));
vi.mock('../../vendor/scm/lib/mrp-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/mrp-queries')>()),
  useMrp: (args: { includeUndated?: boolean }) => {
    lastIncludeUndated = args.includeUndated;
    return { data: mrpData, isLoading: false, isError: false, error: null, refetch: () => {} };
  },
  useCategoryLeadTimes: () => ({ data: { leadTimes: {} }, isLoading: false }),
  useUpdateCategoryLeadTime: () => ({ mutate: () => {}, isPending: false }),
  useRegenerateMrp: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock('../../vendor/scm/lib/auth', () => ({
  useAuth: () => ({ user: { id: 'u1', role: 'ADMIN' } }),
  isAdminLevel: () => true,
}));
vi.mock('../../vendor/scm/lib/suppliers-queries', () => ({
  useSuppliers: () => ({ data: [] }),
  useCreateBinding: () => ({ mutateAsync: async () => ({}), isPending: false }),
  useCreatePosFromSoItems: () => ({ mutate: () => {}, mutateAsync: async () => ({}), isPending: false }),
}));

import { Mrp } from './Mrp';

const renderPage = () => render(<MemoryRouter><Mrp /></MemoryRouter>);

describe('MRP — undated demand', () => {
  beforeEach(() => {
    mrpData = response({ lines: 0, shortageUnits: 0, sofaSets: 0, sofaShortageUnits: 0, hidden: true });
    lastIncludeUndated = undefined;
  });

  test('an undated ORDER LINE is tagged "No date"; a dated one still shows its date', () => {
    mrpData = response(
      { lines: 1, shortageUnits: 5, sofaSets: 0, sofaShortageUnits: 0, hidden: false },
      bedframeSku(),
    );
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Bedframe' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand' }));

    expect(screen.getByText('SO-DATED')).toBeTruthy();
    expect(screen.getByText('SO-UNDATED')).toBeTruthy();
    expect(screen.getAllByText('No date')).toHaveLength(1);
    expect(screen.getAllByText('01/12/2026').length).toBeGreaterThan(0);
  });

  test('the undated SUMMARY BANNER is gone — the payload carries counts, the page states none', () => {
    mrpData = response({ lines: 81, shortageUnits: 60, sofaSets: 7, sofaShortageUnits: 5, hidden: true });
    renderPage();
    expect(screen.queryByText(/sofa sets/)).toBeNull();
    expect(screen.queryByText(/hidden from this view/i)).toBeNull();

    fireEvent.click(screen.getByRole('tab', { name: 'Bedframe' }));
    expect(screen.queryByText(/hidden from this view/)).toBeNull();
    expect(screen.queryByText(/listed below, sorted last and marked No date/)).toBeNull();
    expect(screen.queryByText(/order lines/)).toBeNull();
    expect(screen.queryByText('81')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show them' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Hide them' })).toBeNull();
  });

  test('"Show no-date" is the surviving toggle: off by default, and it drives the request', () => {
    mrpData = response({ lines: 81, shortageUnits: 60, sofaSets: 0, sofaShortageUnits: 0, hidden: true });
    renderPage();

    const box = screen.getByLabelText('Show no-date') as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(lastIncludeUndated).toBe(false);

    fireEvent.click(box);
    expect((screen.getByLabelText('Show no-date') as HTMLInputElement).checked).toBe(true);
    expect(lastIncludeUndated).toBe(true);
  });
});
