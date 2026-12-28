import { useEffect, useState } from 'react';
import { fetchScanSlipImageBlobUrl } from '../lib/slip';

export type OrderSlipPhotoProps = {
  imageKey: string;
  title?: string;
  alt?: string;
  maxWidth?: number;
};

export function OrderSlipPhoto({
  imageKey,
  title = 'Order slip',
  alt = 'The customer\'s handwritten order slip',
  maxWidth = 360,
}: OrderSlipPhotoProps) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let url: string | null = null;
    setSrc(null);
    setError(null);
    fetchScanSlipImageBlobUrl(imageKey)
      .then((u) => {
        if (cancelled) { URL.revokeObjectURL(u); return; }
        url = u;
        setSrc(u);
      })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : 'Something went wrong.'); });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [imageKey]);

  return (
    <div>
      {error ? (
        <div className="text-[12.5px] text-danger" role="status">
          The order slip photo could not be loaded, which is not the same as this
          order having none. {error}
        </div>
      ) : src ? (
        <a href={src} target="_blank" rel="noreferrer" title={`${title} — open full size in a new tab`}>
          <img
            src={src}
            alt={alt}
            style={{
              maxWidth, width: '100%', height: 'auto', cursor: 'zoom-in',
              border: '1px solid var(--c-line, #E5E1DC)', borderRadius: 8, background: '#fff',
            }}
          />
        </a>
      ) : (
        <div className="text-[12.5px] text-ink-muted">Loading…</div>
      )}
    </div>
  );
}
