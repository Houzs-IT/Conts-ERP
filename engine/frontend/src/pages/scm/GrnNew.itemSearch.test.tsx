/* New Goods Receipt, a hand-added line (27 Dec 2026). Its Item Code box asked the server for EVERY SKU matching the two
 * letters typed (most of 18,000), and the page read the whole SKU list again to learn a bound SKU's category. Pinned:
 * the box asks for the first matches of what is typed, a pick still fills the line's name and group, the supplier's own
 * SKUs give a bound pick its group, and the whole list is never asked for. Mounts the real form, data hooks faked. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const idle = { data: [], isLoading: false };
  return {
    po: {
      data: {
        purchaseOrder: { id: 'po-1', po_number: 'TC-PO-2612-001', supplier_id: 'sup-1', supplier: { name: 'Tile Supplier', code: 'S-1' }, currency: 'MYR', purchase_location_id: 'wh-1' },
        items: [{ id: 'poi-1', material_kind: 'mfg_product', item_code: 'RN-TILE', material_name: 'Floor tile', supplier_sku: null, item_group: 'others', variants: null, qty: 12, received_qty: 0, unit_price_sen: 1000 }],
      },
      isLoading: false,
    },
    idle,
    none: { data: undefined, isLoading: false },
    noSkus: { data: undefined, isLoading: false, byCode: new Map<string, never>() },
    supplier: { data: undefined as unknown, isLoading: false },
    found: { data: { products: [{ id: 'p9', code: 'GR-9', name: 'Grout grey', category: 'WORKS' }], more: true }, isLoading: false },
    supplierSkus: { data: [{ id: 'p7', code: 'BD-7', name: 'Bound adhesive', category: 'WORKS' }], isLoading: false },
    searches: [] as Array<{ search: string; enabled?: boolean }>,
    supplierAsked: [] as Array<string | null>,
    warehouses: { data: [{ id: 'wh-1', code: 'KL', name: 'KL', is_default: true }], isLoading: false },
  };
});

vi.mock('../../vendor/scm/lib/suppliers-queries', () => ({
  usePurchaseOrders: () => h.idle,
  usePurchaseOrderDetail: () => h.po,
  useSuppliers: () => h.idle,
  useSupplierDetail: () => h.supplier,
}));
vi.mock('../../vendor/scm/lib/grn-queries', () => ({
  useCreateGrn: () => ({ mutateAsync: vi.fn(), isPending: false }),
  usePostGrn: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('../../vendor/scm/lib/currencies-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/currencies-queries')>()),
  useActiveCurrencies: () => h.idle,
}));
vi.mock('../../vendor/scm/lib/mfg-products-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/mfg-products-queries')>()),
  useMfgProducts: () => { throw new Error('the whole SKU list must not be read on New Goods Receipt'); },
  useMfgProductSearch: (opts: { search: string; enabled?: boolean }) => { h.searches.push(opts); return opts.enabled ? h.found : h.none; },
  useMfgProductsByCodes: () => h.noSkus,
  useSupplierSkus: (supplierId: string | null) => { h.supplierAsked.push(supplierId); return supplierId ? h.supplierSkus : h.none; },
  useMaintenanceConfig: () => h.none,
  useSpecialAddons: () => h.idle,
}));
vi.mock('../../vendor/scm/lib/inventory-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/inventory-queries')>()),
  useWarehouses: () => h.warehouses,
}));
vi.mock('../../vendor/scm/lib/warehouse-queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../vendor/scm/lib/warehouse-queries')>()),
  useRacks: () => h.idle,
}));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => vi.fn() }));

import { GrnNew } from './GrnNew';

afterEach(() => { cleanup(); h.searches.length = 0; h.supplierAsked.length = 0; h.supplier.data = undefined; });

const open = () => render(<MemoryRouter initialEntries={['/scm/grns/new?poId=po-1']}><GrnNew /></MemoryRouter>);
const pause = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });

describe('New Goods Receipt: a hand-added line searches the server', () => {
  it('sends what is typed, offers the matches, and a pick fills the name and group', async () => {
    open();
    // Before a line is added by hand nothing is searched and no supplier SKUs are read.
    expect(h.searches.every((asked) => !asked.enabled)).toBe(true);
    expect(h.supplierAsked.every((id) => id === null)).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: /Add line/i }));
    const box = screen.getByPlaceholderText(/Type ≥2 chars to search SKUs/) as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'gro' } });
    await pause();
    expect(h.searches.at(-1)).toMatchObject({ search: 'gro', enabled: true });
    const offered = [...document.getElementById(box.getAttribute('list')!)!.querySelectorAll('option')].map((option) => option.value);
    expect(offered).toEqual(['GR-9']);

    fireEvent.change(box, { target: { value: 'GR-9' } });
    expect(box.value).toBe('GR-9');
    expect(screen.getByDisplayValue('Grout grey')).toBeTruthy();
    // The saved PO line above keeps its own code and name.
    expect(screen.getByDisplayValue('RN-TILE')).toBeTruthy();
  });

  it('a SKU bound to the supplier takes its group from the supplier\'s own SKUs', async () => {
    h.supplier.data = { supplier: { id: 'sup-1', code: 'S-1', name: 'Tile Supplier', currency: 'MYR' }, bindings: [{ id: 'b7', supplier_id: 'sup-1', material_kind: 'mfg_product', item_code: 'BD-7', material_name: 'Bound adhesive', supplier_sku: 'TS-7', unit_price_sen: 2500, currency: 'MYR' }] };
    open();
    fireEvent.click(screen.getByRole('button', { name: /Add line/i }));
    expect(h.supplierAsked.at(-1)).toBe('sup-1');
    const box = screen.getByPlaceholderText(/Pick one of this supplier/) as HTMLInputElement;
    fireEvent.change(box, { target: { value: 'BD-7' } });
    expect(screen.getByDisplayValue('Bound adhesive')).toBeTruthy();
    expect(screen.getAllByText(/^works$/i).length).toBeGreaterThan(0);
  });
});
