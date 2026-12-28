import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';

vi.mock('@tanstack/react-query', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-query')>()),
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));
vi.mock('../../vendor/scm/lib/mfg-products-queries', () => ({
  useCreateMfgProduct: () => ({ mutate: vi.fn(), isPending: false }),
}));
import type { RawSku } from './RawMaterialAddPanel';
const h = vi.hoisted(() => ({
  page: { skus: [] as RawSku[], total: 0, more: false },
  seeded: [] as RawSku[],
  terms: [] as string[],
}));
vi.mock('../../vendor/scm/lib/production-order-queries', () => ({
  useRawSkus: (_enabled: boolean, term: string) => { h.terms.push(term); return { data: h.page, isFetching: false }; },
  useRawSkusByCode: () => ({ data: h.seeded }),
}));
vi.mock('../../vendor/scm/components/NotifyDialog', () => ({ useNotify: () => vi.fn() }));
vi.mock('../../hooks/useToast', () => ({ useToast: () => ({ success: vi.fn() }) }));


import { RawMaterialAddPanel } from './RawMaterialAddPanel';

const GYPSUM: RawSku = { code: 'PTN-KNK-002', name: 'Indogyps Gypsum Board 4x6 9mm', uom: 'PCS', suppliers: [{ code: '400-K003', name: 'K & K GYPSUM MARKETING SDN BHD', sku: 'TCK215' }, { code: '400-B001', name: 'BUILT-IN WORKS SDN BHD' }] };
const DOOR: RawSku = { code: 'DOR-KNK-001', name: 'Plywood Normal Full Door', uom: 'NOS', suppliers: [{ code: '400-D010', name: 'DOOR HOUSE' }] };
const GLUE: RawSku = { code: 'GLU-001', name: 'Wood glue', uom: 'BTL', suppliers: [] };

const renderPanel = (props: Partial<Parameters<typeof RawMaterialAddPanel>[0]> = {}) => render(<RawMaterialAddPanel onAdd={vi.fn(() => Promise.resolve())} {...props} />);
const offeredCodes = () => screen.getAllByRole('checkbox').map((box) => box.getAttribute('aria-label'));

beforeEach(() => {
  h.page = { skus: [GYPSUM, DOOR, GLUE], total: 3, more: false };
  h.seeded = [];
  h.terms.length = 0;
});
afterEach(cleanup);

describe('RawMaterialAddPanel', () => {
  it('shows the main supplier, how many others, and No supplier when unbound', () => {
    renderPanel();
    expect(screen.getAllByText('K & K GYPSUM MARKETING SDN BHD +1 more').length).toBeGreaterThan(0);
    expect(screen.getAllByText('DOOR HOUSE').length).toBeGreaterThan(0);
    expect(screen.getAllByText('No supplier').length).toBeGreaterThan(0);
  });

  it('sends the typed term to the server once typing settles', async () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('Search raw materials'), { target: { value: 'tck215' } });
    await waitFor(() => expect(h.terms.at(-1)).toBe('tck215'));
  });

  it('keeps a ticked row at the top when a new search no longer returns it', async () => {
    renderPanel();
    fireEvent.click(screen.getByLabelText('GLU-001 · Wood glue'));
    h.page = { skus: [DOOR], total: 1, more: false };
    fireEvent.change(screen.getByLabelText('Search raw materials'), { target: { value: 'door' } });
    await waitFor(() => expect(offeredCodes()).toEqual(['GLU-001 · Wood glue', 'DOR-KNK-001 · Plywood Normal Full Door']));
    expect((screen.getByLabelText('New quantity of GLU-001') as HTMLInputElement).value).toBe('1');
  });

  it('shows seeded codes outside the results as ticked rows, labelled when the lookup knows them', () => {
    h.seeded = [{ code: 'OLD-9', name: 'Old sealant', uom: 'TUB', suppliers: [] }];
    renderPanel({ seed: { 'OLD-9': '3', 'GONE-1': '2' } });
    expect(offeredCodes().slice(0, 2)).toEqual(['OLD-9 · Old sealant', 'GONE-1']);
    expect((screen.getByLabelText('New quantity of OLD-9') as HTMLInputElement).value).toBe('3');
  });

  it('does not offer codes already on the document', () => {
    renderPanel({ taken: new Set(['GLU-001']) });
    expect(offeredCodes()).toEqual(['PTN-KNK-002 · Indogyps Gypsum Board 4x6 9mm', 'DOR-KNK-001 · Plywood Normal Full Door']);
  });

  it('says how many of the total are shown when the server capped the page', () => {
    h.page = { skus: [GYPSUM, DOOR, GLUE], total: 15324, more: true };
    renderPanel();
    expect(screen.getByText('Showing 3 of 15,324. Type to narrow.')).toBeTruthy();
  });
});
