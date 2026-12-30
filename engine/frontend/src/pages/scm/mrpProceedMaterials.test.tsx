/* MRP Make PO with raw materials and sales order lines ticked together: only the materials used to be ordered. */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { MrpResponse, MrpSku } from '../../vendor/scm/lib/mrp-queries';

const sku = (itemCode: string, shortage: number): MrpSku => ({
  warehouseId: null, warehouseCode: null, warehouseName: null,
  itemCode, variantKey: '', variantLabel: null,
  description: `${itemCode} mattress`, category: 'MATTRESS',
  qtyNeeded: 2, stock: 2 - shortage, poOutstanding: 0, shortage,
  mainSupplierCode: null, mainSupplierName: null, suppliers: [],
  lines: [{
    soItemId: `si-${itemCode}`, soDocNo: `SO-${itemCode}`, lineNo: 1, createdAt: null,
    debtorName: 'CUST', customerState: null, soDate: '2026-09-01',
    deliveryDate: '2026-10-01', processingDate: null, orderByDate: null,
    qty: 2, source: 'shortage', poNumber: null, poEta: null,
    shortageQty: shortage, poSupplierId: null, poSupplierName: null,
  }],
});

const mrpData: MrpResponse = {
  asOf: '2026-11-27T00:00:00Z',
  computedAt: '2026-11-27T01:02:03.000Z',
  categories: ['MATTRESS'], warehouses: [], sofaSets: [],
  skus: [sku('MT-SHORT', 2), { ...sku('PLY-RAW', 2), lines: sku('PLY-RAW', 2).lines.map((l) => ({ ...l, productionMaterialId: l.soItemId, productionOrderId: 'o1' })) }],
  undated: { lines: 0, shortageUnits: 0, sofaSets: 0, sofaShortageUnits: 0, hidden: true },
  totals: { skuCount: 1, shortageSkuCount: 1, shortageUnits: 2, sofaSetCount: 0, sofaSetShortageCount: 0 },
};

const createPos = vi.fn(async (_body: Record<string, unknown>) => ({ created: [{ poNumber: 'PO-0001' }] }));

vi.mock('../../vendor/scm/lib/renovation-catalog-queries', () => ({ useRenovationCatalog: () => ({ query: { data: undefined }, groups: [] }) }));
vi.mock('../../vendor/scm/lib/mrp-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/mrp-queries')>()),
  useMrp: () => ({ data: mrpData, isLoading: false, isError: false, error: null, refetch: () => {} }),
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
  useCreatePosFromSoItems: () => ({ mutate: () => {}, mutateAsync: createPos, isPending: false }),
}));

const createMaterialPos = vi.fn(async (_body: Record<string, unknown>) => ({ total: 1, created: [{ id: 'm', poNumber: 'PO-RAW' }] }));
vi.mock('../../vendor/scm/lib/production-order-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/production-order-queries')>()),
  createMaterialPos: (body: Record<string, unknown>) => createMaterialPos(body),
}));

import { Mrp } from './Mrp';

const pickBothAndConfirm = () => {
  render(<MemoryRouter><Mrp /></MemoryRouter>);
  const tab = screen.queryByRole('tab', { name: /mattress/i });
  if (tab) fireEvent.click(tab);
  for (const code of ['MT-SHORT', 'PLY-RAW']) fireEvent.click(within(screen.getByText(code).closest('tr[data-vrow]') as HTMLElement).getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: /^Make PO/ }));
  const dialog = screen.getByRole('heading', { name: 'Make PO' }).parentElement as HTMLElement;
  fireEvent.click(within(dialog).getByRole('button', { name: /^Confirm/ }));
};

beforeEach(() => { createPos.mockClear(); createMaterialPos.mockClear(); });

describe('raw materials ticked together with sales order lines', () => {
  test('both are ordered, each through its own convert', async () => {
    pickBothAndConfirm();
    expect(await screen.findByText('Successfully created 2 POs')).toBeTruthy();
    expect(createMaterialPos.mock.calls[0]![0]).toMatchObject({ picks: [{ materialId: 'si-PLY-RAW', qty: 2 }] });
    expect(createPos).toHaveBeenCalledTimes(1);
    expect(createPos.mock.calls[0]![0].picks).toMatchObject([{ soItemId: 'si-MT-SHORT', qty: 2 }]);
  });

  test('the sales order lines fail: the materials already ordered are named', async () => {
    createPos.mockRejectedValueOnce(new Error('Something went wrong.'));
    pickBothAndConfirm();
    expect(await screen.findByText(/Already created before this stopped: PO-RAW/)).toBeTruthy();
    await waitFor(() => expect(createPos).toHaveBeenCalledTimes(1));
  });
});
