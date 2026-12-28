import type { R2Bucket } from '@cloudflare/workers-types';

export const THUMB_SUFFIX = '.thumb';

export const THUMB_MAX_BYTES = 1024 * 1024;

export function thumbKeyFor(key: string): string {
  return key + THUMB_SUFFIX;
}

export function isThumbKey(key: string): boolean {
  return key.endsWith(THUMB_SUFFIX) && key.length > THUMB_SUFFIX.length;
}

export function baseKeyOf(key: string): string {
  return isThumbKey(key) ? key.slice(0, -THUMB_SUFFIX.length) : key;
}

export function isValidThumbPart(part: unknown): part is File {
  return (
    typeof part === 'object' &&
    part !== null &&
    part instanceof File &&
    part.size > 0 &&
    part.size <= THUMB_MAX_BYTES &&
    (part.type || '').toLowerCase().startsWith('image/')
  );
}

export async function putOptionalThumb(
  bucket: R2Bucket,
  part: unknown,
  mainKey: string,
  customMetadata?: Record<string, string>,
): Promise<string | null> {
  if (part === undefined || part === null) return null;
  if (!isValidThumbPart(part)) {
    console.warn(`[photo-thumbs] ignoring invalid thumb part for ${mainKey}`);
    return null;
  }
  const key = thumbKeyFor(mainKey);
  try {
    await bucket.put(key, await part.arrayBuffer(), {
      httpMetadata: { contentType: part.type },
      ...(customMetadata ? { customMetadata } : {}),
    });
    return key;
  } catch (e) {
    console.warn(
      `[photo-thumbs] thumb put failed for ${key}: ${e instanceof Error ? e.message : String(e)}`,
    );
    return null;
  }
}

export async function deleteThumbFor(bucket: R2Bucket, mainKey: string): Promise<void> {
  await bucket.delete(thumbKeyFor(mainKey)).catch(() => {});
}
