import type { ReactElement } from 'react';
import { resolveApiAssetUrl } from '../../../components/scm-v2/PhotoGallery';
import { useSkuPhotoThumbByCode } from '../lib/mfg-products-queries';

const SKU_THUMB_PX = 32;

export function SkuPhotoThumb({ itemCode }: { itemCode: string | null | undefined }): ReactElement | null {
  const thumbUrl = useSkuPhotoThumbByCode(itemCode || undefined).data;
  if (!thumbUrl) return null;
  return (
    <img
      src={resolveApiAssetUrl(thumbUrl)}
      alt=""
      width={SKU_THUMB_PX}
      height={SKU_THUMB_PX}
      loading="lazy"
      className="h-8 w-8 flex-none rounded-md border border-border-subtle bg-surface object-cover"
    />
  );
}
