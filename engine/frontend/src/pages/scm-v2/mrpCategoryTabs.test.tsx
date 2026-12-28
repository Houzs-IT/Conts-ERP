import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { MrpResponse } from '../../vendor/scm/lib/mrp-queries';

const EMPTY_TOTALS = {
  skuCount: 0, shortageSkuCount: 0, shortageUnits: 0,
  sofaSetCount: 0, sofaSetShortageCount: 0,
};

const CATALOGUE = [
  'ACCESSORY', 'BEDFRAME', 'BEDLINES', 'CARPET', 'DIFFUSER',
  'DINING', 'MATTRESS', 'SERVICE', 'SOFA',
];

const diningSku = (): MrpResponse['skus'] => [{
  warehouseId: null, warehouseCode: null, warehouseName: null,
  itemCode: 'AN-TABLE TOP', variantKey: 'AN-TABLE TOP', variantLabel: null,
  description: 'Dining table top', category: 'DINING',
  qtyNeeded: 3, stock: 0, poOutstanding: 0, shortage: 3,
  mainSupplierCode: null, mainSupplierName: null, suppliers: [],
  lines: [{
    soItemId: 'si-dining', soDocNo: 'SO-DINING',
    debtorName: 'Beta', customerState: null,
    soDate: '2026-07-01', deliveryDate: '2026-12-01', processingDate: null, orderByDate: null,
    qty: 3, source: 'shortage', poNumber: null, poEta: null, shortageQty: 3,
    poSupplierId: null, poSupplierName: null,
  }],
}];

let mrpData: MrpResponse;
let lastCategory: string | null | undefined;

vi.mock('../../vendor/scm/lib/renovation-catalog-queries', () => ({ useRenovationCatalog: () => ({ query: { data: undefined }, groups: [] }) }));
vi.mock('../../vendor/scm/lib/mrp-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/mrp-queries')>()),
  useMrp: (args: { category: string }) => {
    lastCategory = args.category;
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

describe('MRP — a tab for every category the catalogue holds', () => {
  beforeEach(() => {
    mrpData = {
      asOf: '2026-09-10T00:00:00Z',
      categories: CATALOGUE, warehouses: [], skus: diningSku(), sofaSets: [],
      totals: EMPTY_TOTALS,
    };
    lastCategory = undefined;
  });

  test('a DINING order line is reachable — under Others, and its row renders', () => {
    renderPage();

    const tab = screen.getByRole('tab', { name: 'Others' });
    fireEvent.click(tab);

    expect(lastCategory).toBeNull();
    expect(screen.getByText('AN-TABLE TOP')).toBeTruthy();
  });

  test('the four original tabs are still there, in their original order', () => {
    renderPage();
    const names = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(names.slice(0, 4)).toEqual(['Sofa', 'Bedframe', 'Mattress', 'Accessories']);
  });

  test('the extra categories share ONE Others tab, and SERVICE has none', () => {
    renderPage();
    const names = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(names).toEqual(['Sofa', 'Bedframe', 'Mattress', 'Accessories', 'Others']);
    expect(names).not.toContain('Service');
    for (const gone of ['Bedlines', 'Carpet', 'Diffuser', 'Dining']) {
      expect(names).not.toContain(gone);
    }
  });

  test('a response that carries no category list still renders all five tabs', () => {
    mrpData = { ...mrpData, categories: [] };
    renderPage();
    expect(screen.getAllByRole('tab').map((t) => t.textContent))
      .toEqual(['Sofa', 'Bedframe', 'Mattress', 'Accessories', 'Others']);
  });
});
