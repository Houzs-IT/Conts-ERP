import { THUMB_KEY_SUFFIX } from '../../../lib/imagePipeline';

export const PHOTO_MARKER = ' (photo)';

export const ITEM_PHOTOS_HEADING = 'ITEM PHOTOS';
export const ITEM_PHOTOS_HEADING_CONT = 'ITEM PHOTOS (cont.)';
export const DOC_PHOTOS_HEADING = 'PHOTOS';
export const DOC_PHOTOS_HEADING_CONT = 'PHOTOS (cont.)';

export const THUMB_MM = 52;
export const THUMB_GAP_MM = 2;
export const MAX_THUMBS_PER_ROW = 3;
export const GROUP_HEADER_MM = 5;
export const HEADING_MM = 7;
export const GROUP_GAP_X_MM = 6;
export const GROUP_GAP_Y_MM = 4;
export const MIN_SIDE_W_MM = THUMB_MM + 2;

export function photoKeysOf(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((k): k is string => typeof k === 'string' && k.trim() !== '');
}

export function appendPhotoMarker(lines: readonly string[]): string[] {
  if (lines.length === 0) return [PHOTO_MARKER.trim()];
  return [`${lines[0]}${PHOTO_MARKER}`, ...lines.slice(1)];
}

export type PhotoGroupInput = {
  code: string;
  photoKeys: string[];
};

export type PhotoGroup = {
  chip: string;
  code: string;
  photoKeys: string[];
  document?: boolean;
};

const sameKeys = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((k, i) => k === b[i]);

export function rangeLabel(codes: readonly string[]): string {
  const first = codes[0] ?? '';
  if (codes.length <= 1) return first;
  let prefix = first;
  for (const code of codes.slice(1)) {
    let len = 0;
    while (len < prefix.length && len < code.length && prefix[len] === code[len]) len += 1;
    prefix = prefix.slice(0, len);
    if (prefix === '') break;
  }
  const trimmed = prefix.replace(/[-_\s/]+$/, '');
  return trimmed.length >= 3 ? trimmed : first;
}

export function buildPhotoGroups(rows: readonly PhotoGroupInput[]): PhotoGroup[] {
  const groups: PhotoGroup[] = [];
  let i = 0;
  while (i < rows.length) {
    const keys = rows[i]!.photoKeys;
    if (keys.length === 0) { i += 1; continue; }
    let j = i;
    while (j + 1 < rows.length && sameKeys(rows[j + 1]!.photoKeys, keys)) j += 1;
    groups.push({
      chip: j > i ? `Item ${i + 1}-${j + 1}` : `Item ${i + 1}`,
      code: rangeLabel(rows.slice(i, j + 1).map((r) => r.code)),
      photoKeys: [...keys],
    });
    i = j + 1;
  }
  return groups;
}

export function photoKeyOwners(
  rows: ReadonlyArray<{ id: string | null | undefined; photoKeys: readonly string[] }>,
): Map<string, string> {
  const owners = new Map<string, string>();
  for (const row of rows) {
    const id = (row.id ?? '').trim();
    if (!id) continue;
    for (const key of row.photoKeys) {
      if (!owners.has(key)) owners.set(key, id);
    }
  }
  return owners;
}

export function groupGridSize(count: number): { cols: number; rows: number } {
  const n = Math.max(0, Math.floor(count));
  if (n === 0) return { cols: 0, rows: 0 };
  return { cols: Math.min(n, MAX_THUMBS_PER_ROW), rows: Math.ceil(n / MAX_THUMBS_PER_ROW) };
}

export function groupBoxSize(count: number): { w: number; h: number } {
  const { cols, rows } = groupGridSize(count);
  if (cols === 0) return { w: 0, h: 0 };
  return {
    w: cols * THUMB_MM + (cols - 1) * THUMB_GAP_MM,
    h: GROUP_HEADER_MM + rows * THUMB_MM + (rows - 1) * THUMB_GAP_MM,
  };
}

export function splitOversizeGroups(groups: readonly PhotoGroup[], maxPhotos: number): PhotoGroup[] {
  const cap = Math.max(MAX_THUMBS_PER_ROW, maxPhotos - (maxPhotos % MAX_THUMBS_PER_ROW));
  return groups.flatMap((g) => {
    if (g.photoKeys.length <= cap) return [g];
    const parts: PhotoGroup[] = [];
    for (let i = 0; i < g.photoKeys.length; i += cap) {
      parts.push({ ...g, chip: i === 0 ? g.chip : `${g.chip} (cont.)`, photoKeys: g.photoKeys.slice(i, i + cap) });
    }
    return parts;
  });
}

export type PhotoRegion = { x: number; y: number; w: number; bottom: number };
export type PhotoPlacement = { x: number; y: number; page: number };

export function layoutPhotoGroups(
  sizes: ReadonlyArray<{ w: number; h: number }>,
  regions: readonly PhotoRegion[],
  pageRegion: PhotoRegion,
): { placements: PhotoPlacement[]; pagesAdded: number; endY: number } {
  const placements: PhotoPlacement[] = [];
  if (regions.length === 0) return { placements, pagesAdded: 0, endY: pageRegion.y };
  let page = 0;
  let regionIdx = 0;
  let region = regions[0]!;
  let curX = 0;
  let rowTop = region.y;
  let rowH = 0;
  for (const s of sizes) {
    let hops = 0;
    for (;;) {
      if (curX > 0 && curX + s.w > region.w) {
        rowTop += rowH + GROUP_GAP_Y_MM;
        curX = 0;
        rowH = 0;
      }
      const fits = curX + s.w <= region.w && rowTop + s.h <= region.bottom;
      const lastResort = hops > regions.length && curX === 0 && rowTop === region.y;
      if (fits || lastResort) {
        placements.push({ x: region.x + curX, y: rowTop, page });
        curX += s.w + GROUP_GAP_X_MM;
        if (s.h > rowH) rowH = s.h;
        break;
      }
      hops += 1;
      if (regionIdx + 1 < regions.length) {
        regionIdx += 1;
        region = regions[regionIdx]!;
      } else {
        page += 1;
        region = pageRegion;
      }
      curX = 0;
      rowTop = region.y;
      rowH = 0;
    }
  }
  return { placements, pagesAdded: page, endY: rowTop + rowH };
}

export type PdfPhotoImage = { dataUrl: string; format: 'JPEG' | 'PNG'; w: number; h: number };

export function sniffImageMime(
  bytes: Uint8Array,
): 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif' | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  return null;
}

export const PDF_THUMB_PX = 1536;

export const PDF_EMAIL_THUMB_PX = 800;

export async function blobToSquarePdfImage(blob: Blob, maxPx: number = PDF_THUMB_PX): Promise<PdfPhotoImage | null> {
  try {
    if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const declared = (blob.type || '').toLowerCase();
    const mime = declared.startsWith('image/') ? declared : sniffImageMime(bytes);
    if (!mime) return null;
    const typed = declared === mime ? blob : new Blob([bytes], { type: mime });
    const bitmap = await createImageBitmap(typed);
    try {
      const longest = Math.max(bitmap.width, bitmap.height);
      if (!(longest > 0)) return null;
      const scale = Math.min(1, maxPx / longest);
      const cw = Math.max(1, Math.round(bitmap.width * scale));
      const ch = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(bitmap, 0, 0, bitmap.width, bitmap.height, 0, 0, cw, ch);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      if (dataUrl.startsWith('data:image/jpeg')) return { dataUrl, format: 'JPEG', w: cw, h: ch };
      if (dataUrl.startsWith('data:image/png')) return { dataUrl, format: 'PNG', w: cw, h: ch };
      return null;
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

export async function fetchLinePhotoForPdf(
  fetchExact: (fullKey: string) => Promise<Blob>,
  baseKey: string,
): Promise<Blob> {
  try {
    return await fetchExact(baseKey + THUMB_KEY_SUFFIX);
  } catch {
    return await fetchExact(baseKey);
  }
}

export async function collectPhotoImages(
  groups: readonly PhotoGroup[],
  fetchThumbBlob: (photoKey: string) => Promise<Blob>,
  toImage: (blob: Blob) => Promise<PdfPhotoImage | null>,
  concurrency = 4,
): Promise<Map<string, PdfPhotoImage>> {
  const keys = [...new Set(groups.flatMap((g) => g.photoKeys))];
  const out = new Map<string, PdfPhotoImage>();
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < keys.length) {
      const key = keys[next]!;
      next += 1;
      try {
        const img = await toImage(await fetchThumbBlob(key));
        if (img) out.set(key, img);
      } catch {
        // Skipped silently — a missing/broken thumb must never fail the PDF.
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, keys.length) }, () => worker()),
  );
  return out;
}

export type PdfDocLike = {
  addPage(): unknown;
  setFont(family: string, style?: string): unknown;
  setFontSize(size: number): unknown;
  setTextColor(color: number): unknown;
  setDrawColor(color: number): unknown;
  setLineWidth(width: number): unknown;
  text(text: string, x: number, y: number): unknown;
  rect(x: number, y: number, w: number, h: number): unknown;
  addImage(dataUrl: string, format: string, x: number, y: number, w: number, h: number): unknown;
  getTextWidth(text: string): number;
};

function fitText(doc: PdfDocLike, text: string, maxW: number): string {
  if (doc.getTextWidth(text) <= maxW) return text;
  const ellipsis = '…';
  let t = text;
  while (t.length > 1 && doc.getTextWidth(t + ellipsis) > maxW) t = t.slice(0, -1);
  return t + ellipsis;
}

function drawHeadingText(doc: PdfDocLike, text: string, x: number, y: number): void {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(0);
  doc.text(text, x, y + 4);
}

function drawGroup(
  doc: PdfDocLike,
  group: PhotoGroup,
  images: ReadonlyMap<string, PdfPhotoImage>,
  x: number,
  y: number,
): void {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(0);
  doc.text(group.chip, x, y + 3.2);
  const chipW = doc.getTextWidth(group.chip);
  const { w } = groupBoxSize(group.photoKeys.length);
  const codeMax = w - chipW - 2;
  if (group.code && codeMax > 4) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(110);
    doc.text(fitText(doc, group.code, codeMax), x + chipW + 2, y + 3.2);
    doc.setTextColor(0);
  }
  doc.setDrawColor(120);
  doc.setLineWidth(0.2);
  group.photoKeys.forEach((key, i) => {
    const img = images.get(key);
    if (!img) return;
    const col = i % MAX_THUMBS_PER_ROW;
    const row = Math.floor(i / MAX_THUMBS_PER_ROW);
    const tx = x + col * (THUMB_MM + THUMB_GAP_MM);
    const ty = y + GROUP_HEADER_MM + row * (THUMB_MM + THUMB_GAP_MM);
    try {
      const ar = img.w > 0 && img.h > 0 ? img.w / img.h : 1;
      const dw = ar >= 1 ? THUMB_MM : THUMB_MM * ar;
      const dh = ar >= 1 ? THUMB_MM / ar : THUMB_MM;
      doc.addImage(img.dataUrl, img.format, tx + (THUMB_MM - dw) / 2, ty + (THUMB_MM - dh) / 2, dw, dh);
      doc.rect(tx, ty, THUMB_MM, THUMB_MM);
    } catch {
      // Per-photo best-effort — a bad image skips its tile, never the doc.
    }
  });
}

export type DrawPhotoBlockOpts = {
  margin: number;
  contentW: number;
  startY: number;
  pageBottom: number;
  pageTop: number;
  side: PhotoRegion | null;
  onNewPage: (() => void) | null;
};

export function drawItemPhotosBlock(
  doc: PdfDocLike,
  groups: readonly PhotoGroup[],
  images: ReadonlyMap<string, PdfPhotoImage>,
  opts: DrawPhotoBlockOpts,
): { drew: boolean; endY: number; pagesAdded: number } {
  const fresh = opts.pageBottom - (opts.pageTop + HEADING_MM + GROUP_HEADER_MM);
  const rowsOnAPage = Math.max(1, Math.floor((fresh + THUMB_GAP_MM) / (THUMB_MM + THUMB_GAP_MM)));
  const drawable = splitOversizeGroups(
    groups
      .map((g) => ({ ...g, photoKeys: g.photoKeys.filter((k) => images.has(k)) }))
      .filter((g) => g.photoKeys.length > 0),
    rowsOnAPage * MAX_THUMBS_PER_ROW,
  );
  if (drawable.length === 0) return { drew: false, endY: opts.startY, pagesAdded: 0 };
  const printed = new Set(drawable.flatMap((g) => g.photoKeys));
  const missing = new Set(groups.flatMap((g) => g.photoKeys).filter((k) => !printed.has(k))).size;
  const documentOnly = drawable.every((g) => g.document);
  const heading = (documentOnly ? DOC_PHOTOS_HEADING : ITEM_PHOTOS_HEADING)
    + (missing > 0 ? ` (${missing} could not be printed)` : '');
  const headingCont = documentOnly ? DOC_PHOTOS_HEADING_CONT : ITEM_PHOTOS_HEADING_CONT;

  const side = opts.side;
  const useSide =
    side !== null &&
    side.w >= MIN_SIDE_W_MM &&
    side.bottom - side.y >= HEADING_MM + GROUP_HEADER_MM + THUMB_MM;
  const regions: PhotoRegion[] = useSide
    ? [
        { x: side.x, y: side.y + HEADING_MM, w: side.w, bottom: side.bottom },
        { x: opts.margin, y: opts.startY, w: opts.contentW, bottom: opts.pageBottom },
      ]
    : [{ x: opts.margin, y: opts.startY + HEADING_MM, w: opts.contentW, bottom: opts.pageBottom }];
  const pageRegion: PhotoRegion = {
    x: opts.margin,
    y: opts.pageTop + HEADING_MM,
    w: opts.contentW,
    bottom: opts.pageBottom,
  };

  const sizes = drawable.map((g) => groupBoxSize(g.photoKeys.length));
  const { placements, pagesAdded, endY } = layoutPhotoGroups(sizes, regions, pageRegion);

  const startsLater = placements[0]!.page > 0;
  if (!startsLater) {
    drawHeadingText(
      doc,
      heading,
      useSide ? side.x : opts.margin,
      useSide ? side.y : opts.startY,
    );
  }
  let curPage = 0;
  drawable.forEach((group, gi) => {
    const p = placements[gi]!;
    while (curPage < p.page) {
      doc.addPage();
      curPage += 1;
      if (opts.onNewPage) opts.onNewPage();
      drawHeadingText(doc, startsLater && curPage === 1 ? heading : headingCont, opts.margin, opts.pageTop);
    }
    drawGroup(doc, group, images, p.x, p.y);
  });
  doc.setTextColor(0);
  return { drew: true, endY, pagesAdded };
}
