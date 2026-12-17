import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

const skuPhoto = vi.hoisted(() => ({ thumbUrl: null as string | null }));

vi.mock('../lib/mfg-products-queries', () => ({
  useSkuPhotoThumbByCode: () => ({ data: skuPhoto.thumbUrl }),
}));

const { SkuPhotoThumb } = await import('./SkuPhotoThumb');

describe('SKU photo on a PO / DO line', () => {
  it('shows the SKU thumbnail at a fixed 32px size', () => {
    skuPhoto.thumbUrl = '/api/scm/mfg-products/p1/photo/desk.webp.thumb';
    const { container } = render(<SkuPhotoThumb itemCode="FUR-HLM-122022" />);
    const thumbnail = container.querySelector('img');
    expect(thumbnail?.getAttribute('src')).toContain('desk.webp.thumb');
    expect(thumbnail?.getAttribute('width')).toBe('32');
  });

  it('renders nothing when the SKU has no photo', () => {
    skuPhoto.thumbUrl = null;
    const { container } = render(<SkuPhotoThumb itemCode="BED-HKA-1013-Q" />);
    expect(container.firstChild).toBeNull();
  });
});
