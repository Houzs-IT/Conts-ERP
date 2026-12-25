// MRP on a phone: short rows first, one card each, ordering by tick.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, test, vi } from 'vitest';
import type { MrpResponse, MrpSku } from '../../vendor/scm/lib/mrp-queries';

const SUPPLIER = { supplierId: 'sup-1', code: 'S001', name: 'Alpha Supply', isMain: true };

const sku = (itemCode: string, delivery: string, source: 'shortage' | 'stock'): MrpSku => ({
  warehouseId: 'W1', warehouseCode: 'KL', warehouseName: 'KL WAREHOUSE',
  itemCode, variantKey: '', variantLabel: null, description: `${itemCode} item`, category: 'MATTRESS',
  qtyNeeded: 2, stock: source === 'stock' ? 2 : 0, poOutstanding: 0, shortage: source === 'shortage' ? 2 : 0,
  mainSupplierCode: 'S001', mainSupplierName: 'Alpha Supply', suppliers: [SUPPLIER],
  lines: [{
    soItemId: `line-${itemCode}`, soDocNo: `SO-${itemCode}`, debtorName: 'Customer One', customerState: null,
    soDate: '2026-09-11', deliveryDate: delivery, processingDate: null, orderByDate: null,
    qty: 2, source, poNumber: null, poEta: null, shortageQty: source === 'shortage' ? 2 : 0, poSupplierId: null, poSupplierName: null,
  }],
});

const data: MrpResponse = {
  asOf: '2026-09-11T00:00:00Z', categories: ['MATTRESS'], warehouses: [], sofaSets: [],
  skus: [sku('COVERED', '2026-10-01', 'stock'), sku('LATER', '2026-12-01', 'shortage'), sku('SOONER', '2026-11-01', 'shortage')],
  undated: { lines: 0, shortageUnits: 0, sofaSets: 0, sofaShortageUnits: 0, hidden: true },
  totals: { skuCount: 3, shortageSkuCount: 2, shortageUnits: 4, sofaSetCount: 0, sofaSetShortageCount: 0 },
};

vi.mock('../../mobile/useIsMobile', () => ({ useIsMobile: () => true }));
vi.mock('../../vendor/scm/lib/renovation-catalog-queries', () => ({ useRenovationCatalog: () => ({ query: { data: undefined }, groups: [] }) }));
vi.mock('../../vendor/scm/lib/mrp-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/mrp-queries')>()),
  useMrp: () => ({ data, isLoading: false, isError: false, isFetching: false, error: null, refetch: () => {} }),
  useCategoryLeadTimes: () => ({ data: { leadTimes: {} }, isLoading: false }),
  useUpdateCategoryLeadTime: () => ({ mutate: () => {}, isPending: false }),
  useRegenerateMrp: () => ({ mutate: () => {}, isPending: false }),
}));
vi.mock('../../vendor/scm/lib/auth', () => ({ useAuth: () => ({ user: { id: 'u1' } }), isAdminLevel: () => false }));
vi.mock('../../vendor/scm/lib/suppliers-queries', () => ({
  useSuppliers: () => ({ data: [] }),
  useCreateBinding: () => ({ mutateAsync: async () => ({}), isPending: false }),
  useCreatePosFromSoItems: () => ({ mutate: () => {}, mutateAsync: async () => ({}), isPending: false }),
}));

import { Mrp } from './Mrp';
import { mrpFirstTab } from './mrp-phone';

const codes = () => screen.getAllByTestId('mrp-phone-card').map((c) => within(c).getByText(/^(SOONER|LATER|COVERED)$/).textContent);

describe('MRP on a phone', () => {
  const open = () => {
    render(<MemoryRouter><Mrp /></MemoryRouter>);
    fireEvent.click(screen.getByRole('tab', { name: /Mattress/ }));
  };

  test('opens on the rows to order, earliest delivery first, and All keeps the short ones on top', () => {
    open();
    expect(codes()).toEqual(['SOONER', 'LATER']);
    fireEvent.click(screen.getByRole('button', { name: /^All 3/ }));
    expect(codes()).toEqual(['SOONER', 'LATER', 'COVERED']);
  });

  test('opens on the first tab that has something to order', () => {
    render(<MemoryRouter><Mrp /></MemoryRouter>);
    expect(screen.getByRole('tab', { name: /Mattress/ }).getAttribute('aria-selected')).toBe('true');
    expect(mrpFirstTab([{ value: 'works', toOrder: 0 }, { value: 'furniture', toOrder: 2 }], 'works')).toBe('furniture');
    expect(mrpFirstTab([{ value: 'works', toOrder: 1 }, { value: 'furniture', toOrder: 2 }], 'works')).toBe('works');
    expect(mrpFirstTab([{ value: 'works', toOrder: 0 }], 'works')).toBe('works');
  });

  test('ticking a card arms the order button, and the details open by tap', () => {
    open();
    expect((screen.getByRole('button', { name: 'Tick what to order' }) as HTMLButtonElement).disabled).toBe(true);
    const first = screen.getAllByTestId('mrp-phone-card')[0]!;
    fireEvent.click(within(first).getByRole('checkbox', { name: /SOONER/ }));
    expect(screen.getByRole('button', { name: 'Proceed PO (1)' })).toBeTruthy();
    fireEvent.click(within(first).getByRole('button', { name: 'Show all details' }));
    expect(within(first).getByTestId('mrp-phone-line')).toBeTruthy();
  });
});
