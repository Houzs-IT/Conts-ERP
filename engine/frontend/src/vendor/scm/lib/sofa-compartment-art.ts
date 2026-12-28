export type ArtBbox = { l: number; t: number; r: number; b: number };

export const ART_BBOX_FALLBACK: ArtBbox = { l: 0.1, t: 0.2, r: 0.9, b: 0.8 };

const BUNDLED_PREFIX = 'sofa-modules/';
const UPLOADED_PREFIX = 'sofa-compartments/';

export function resolveCompartmentArtUrl(
  code: string,
  imageKey: string | undefined | null,
  apiBase: string,
): string | null {
  if (!imageKey) return null;
  if (/^https?:\/\//i.test(imageKey)) return imageKey;
  if (imageKey.startsWith(UPLOADED_PREFIX)) {
    return `${apiBase}/maintenance-config/sofa-compartments/${encodeURIComponent(code)}`
      + `/photo/${encodeURIComponent(imageKey)}`;
  }
  if (imageKey.startsWith(BUNDLED_PREFIX)) {
    const stem = imageKey.slice(BUNDLED_PREFIX.length).replace(/\.(svg|png)$/i, '');
    return `/${BUNDLED_PREFIX}${stem}.png`;
  }
  return `/${imageKey}`;
}

export function measureArtBbox(img: HTMLImageElement | ImageBitmap): ArtBbox {
  try {
    const w = img.width;
    const h = img.height;
    if (!(w > 0) || !(h > 0)) return ART_BBOX_FALLBACK;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return ART_BBOX_FALLBACK;
    ctx.drawImage(img as CanvasImageSource, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;
    let minX = w; let minY = h; let maxX = 0; let maxY = 0;
    for (let y = 0; y < h; y += 2) {
      for (let x = 0; x < w; x += 2) {
        if (d[(y * w + x) * 4 + 3]! > 16) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return ART_BBOX_FALLBACK;
    return { l: minX / w, t: minY / h, r: maxX / w, b: maxY / h };
  } catch {
    return ART_BBOX_FALLBACK;
  }
}

export type CompartmentArt = { dataUrl: string; format: 'PNG'; rot: number };

export const ART_PX = 512;

export async function loadCompartmentArt(url: string, rot = 0): Promise<CompartmentArt | null> {
  try {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
    const img = await new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = url;
    });
    if (!img) return null;

    const bbox = measureArtBbox(img);
    const sx = bbox.l * img.width;
    const sy = bbox.t * img.height;
    const sw = Math.max(1, (bbox.r - bbox.l) * img.width);
    const sh = Math.max(1, (bbox.b - bbox.t) * img.height);

    const scale = Math.min(1, ART_PX / Math.max(sw, sh));
    const cw = Math.max(1, Math.round(sw * scale));
    const ch = Math.max(1, Math.round(sh * scale));

    const quarter = ((Math.round(rot / 90) % 4) + 4) % 4;
    const swap = quarter === 1 || quarter === 3;
    const canvas = document.createElement('canvas');
    canvas.width = swap ? ch : cw;
    canvas.height = swap ? cw : ch;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((quarter * 90 * Math.PI) / 180);
    ctx.drawImage(img, sx, sy, sw, sh, -cw / 2, -ch / 2, cw, ch);

    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.startsWith('data:image/png') ? { dataUrl, format: 'PNG', rot: quarter * 90 } : null;
  } catch {
    return null;
  }
}
