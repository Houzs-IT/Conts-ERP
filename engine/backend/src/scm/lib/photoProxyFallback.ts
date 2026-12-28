import { thumbKeyFor } from '../../services/photoThumbs';

export interface SignedPhotoPayload {
  mode: 'signed';
  signedUrl: string;
  thumbUrl: string;
  expiresAt: string;
}

export interface ProxyPhotoPayload {
  mode: 'proxy';
  proxyPath: string;
  thumbProxyPath: string;
  expiresAt: null;
  reason: string;
}

export type PhotoUrlPayload = SignedPhotoPayload | ProxyPhotoPayload;

export function photoProxyPath(basePath: string, photoKey: string): string {
  return `${basePath}/photos/${encodeURIComponent(photoKey)}`;
}

const warnedOnce = new Set<string>();

export function resetSigningWarnLog(): void {
  warnedOnce.clear();
}

export function warnSigningFailedOnce(tag: string, reason: string): void {
  const dedupeKey = `${tag}:${reason}`;
  if (warnedOnce.has(dedupeKey)) return;
  warnedOnce.add(dedupeKey);
  // eslint-disable-next-line no-console
  console.warn(
    `[${tag}] signed-URL minting failed, serving photos through the authenticated proxy instead: ${reason}`,
  );
}

export function proxyFallbackPayload(
  tag: string,
  basePath: string,
  photoKey: string,
  err: unknown,
): ProxyPhotoPayload {
  const reason = err instanceof Error ? err.message : String(err);
  warnSigningFailedOnce(tag, reason);
  return {
    mode: 'proxy',
    proxyPath: photoProxyPath(basePath, photoKey),
    thumbProxyPath: photoProxyPath(basePath, thumbKeyFor(photoKey)),
    expiresAt: null,
    reason,
  };
}
