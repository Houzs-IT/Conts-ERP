import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { MediaLightbox } from "../MediaLightbox";
import { photoContentType } from "../../vendor/scm/lib/so-line-photo";
import { THUMB_KEY_SUFFIX } from "../../lib/imagePipeline";

export const doLinePhotoLightboxBase = (doId: string, itemId: string): string =>
  `/api/scm/delivery-orders-mfg/${encodeURIComponent(doId)}/items/${encodeURIComponent(itemId)}/photos`;

function Thumb({
  doId, itemId, photoKey, onOpen,
}: {
  doId: string;
  itemId: string;
  photoKey: string;
  onOpen: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const attempt = { cancelled: false, objectUrl: null as string | null };
    const base = doLinePhotoLightboxBase(doId, itemId);
    void (async () => {
      let url: string | null = null;
      try {
        url = await api.fetchBlobUrl(`${base}/${encodeURIComponent(photoKey + THUMB_KEY_SUFFIX)}`, photoContentType(photoKey));
      } catch {
        try {
          url = await api.fetchBlobUrl(`${base}/${encodeURIComponent(photoKey)}`, photoContentType(photoKey));
        } catch (e) {
          if (!attempt.cancelled) setError(e instanceof Error ? e.message : "Photo unavailable");
          return;
        }
      }
      if (attempt.cancelled) {
        if (url) URL.revokeObjectURL(url);
        return;
      }
      attempt.objectUrl = url;
      setSrc(url);
      setError(null);
    })();
    return () => {
      attempt.cancelled = true;
      if (attempt.objectUrl) URL.revokeObjectURL(attempt.objectUrl);
    };
  }, [doId, itemId, photoKey]);

  if (!src) {
    return error ? (
      <span
        title={error}
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-err/40 bg-err-bg text-[9px] font-semibold text-err"
      >
        err
      </span>
    ) : (
      <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded border border-border bg-surface-2 text-[10px] text-ink-muted">
        …
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={onOpen}
      title="Open full size"
      className="h-8 w-8 shrink-0 cursor-zoom-in overflow-hidden rounded border border-black/10 transition-shadow hover:shadow-md"
    >
      <img src={src} alt="Line photo" className="h-full w-full object-cover" />
    </button>
  );
}

export function DoLinePhotoStrip({
  doId, itemId, photoKeys,
}: {
  doId: string;
  itemId: string;
  photoKeys: string[];
}) {
  const [openAt, setOpenAt] = useState<number | null>(null);

  if (!doId || !itemId || photoKeys.length === 0) {
    return <span className="text-[11px] text-ink-muted">—</span>;
  }

  const items = photoKeys.map((k) => ({
    r2_key: encodeURIComponent(k),
    content_type: photoContentType(k),
    caption: k.split("/").pop() || k,
  }));

  return (
    <>
      <span className="flex flex-wrap items-center gap-1">
        {photoKeys.map((k, i) => (
          <Thumb
            key={k}
            doId={doId}
            itemId={itemId}
            photoKey={k}
            onOpen={() => setOpenAt(i)}
          />
        ))}
      </span>
      {openAt !== null && (
        <MediaLightbox
          items={items}
          index={openAt}
          onChange={setOpenAt}
          onClose={() => setOpenAt(null)}
          baseUrl={doLinePhotoLightboxBase(doId, itemId)}
          badge="Line photo"
        />
      )}
    </>
  );
}
