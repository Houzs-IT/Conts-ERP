import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const skuPhoto = vi.hoisted(() => ({ thumbUrl: null as string | null }));

vi.mock('../lib/mfg-products-queries', async (orig) => ({
  ...(await orig<typeof import('../lib/mfg-products-queries')>()),
  useMfgProducts: () => ({ data: [], isSuccess: true, isFetching: false }),
  useMfgProductSearch: () => ({ data: { products: [], more: false }, isSuccess: true, isFetching: false, isPlaceholderData: false }),
  useMaintenanceConfig: () => ({ data: undefined }),
  useSpecialAddons: () => ({ data: [] }),
  useModelAllowedOptionsByCode: () => ({ data: null }),
  useSkuCategoryByCode: () => ({ data: 'FURNITURE' }),
  useSkuPhotoThumbByCode: () => ({ data: skuPhoto.thumbUrl }),
  useSkuUomByCode: () => ({ data: null }),
}));
vi.mock('../lib/fabric-queries', async (orig) => ({
  ...(await orig<typeof import('../lib/fabric-queries')>()),
  useFabricTrackingsLite: () => ({ data: [] }),
  useFabricColoursSearch: () => ({ data: [], isFetching: false }),
}));
vi.mock('../lib/queries', async (orig) => ({
  ...(await orig<typeof import('../lib/queries')>()),
  useFabricLibrary: () => ({ data: [] }),
}));
vi.mock('../lib/sales-order-queries', async (orig) => ({
  ...(await orig<typeof import('../lib/sales-order-queries')>()),
  useUploadSoItemPhoto: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useDeleteSoItemPhoto: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('../lib/auth', async (orig) => ({
  ...(await orig<typeof import('../lib/auth')>()),
  useAuth: () => ({ staff: { id: 1, role: 'admin' } }),
}));
vi.mock('./NotifyDialog', () => ({ useNotify: () => vi.fn() }));

const { SoLineCard } = await import('./SoLineCard');
type Draft = Parameters<typeof SoLineCard>[0]['draft'];

const pickedDeskLine: Draft = {
  itemCode: 'FUR-HLM-122022', itemGroup: 'others', description: 'TILT WALL DESK 109', uom: 'UNIT',
  qty: 1, unitPriceSen: 0, discountSen: 0, unitCostSen: 0, remark: '', variants: {},
  lineDeliveryDate: null,
};

const THUMB_PATH = '/api/scm/mfg-products/mfg-736c50bf621d/photo/mfg-product-photos%2Fmfg-736c50bf621d%2Fhinlim-6b460f55709fd07641471be8303a5c39.webp.thumb';

function renderLine() {
  return render(
    <SoLineCard index={0} draft={pickedDeskLine} onChange={() => {}} onRemove={() => {}} canRemove isEditing variantsRequired={false} seedSofaLegDefault={false} />,
  );
}

describe('SO line card, SKU catalogue photo', () => {
  it('shows the picked SKU thumbnail next to its name', () => {
    skuPhoto.thumbUrl = THUMB_PATH;
    const { container } = renderLine();
    const thumbnail = container.querySelector('img[src$=".webp.thumb"]');
    expect(thumbnail).not.toBeNull();
    expect(thumbnail?.getAttribute('width')).toBe('32');
    expect(thumbnail?.closest('button')?.textContent).toContain('TILT WALL DESK 109');
  });

  it('shows no image and no placeholder when the SKU has no photo', () => {
    skuPhoto.thumbUrl = null;
    const { container } = renderLine();
    expect(container.querySelector('button img')).toBeNull();
  });
});
