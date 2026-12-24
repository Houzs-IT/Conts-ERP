const READABLE = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_BYTES = 3_500_000;

export const needsJpeg = (type: string, size: number): boolean => !READABLE.has(type) || size > MAX_BYTES;

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export const pageFileName = (fileName: string, pageNo: number, type: string): string =>
  `${fileName.replace(/\.[^.]+$/, '')}-p${pageNo}.${EXT[type] ?? 'jpg'}`;
