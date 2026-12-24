export const LEGACY_PROD_HOST = "houzs-erp.pages.dev";

export const CANONICAL_PROD_ORIGIN = "https://erp.houzscentury.com";

export function canonicalRedirectUrl(rawUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }

  if (url.hostname.toLowerCase() !== LEGACY_PROD_HOST) return null;

  return `${CANONICAL_PROD_ORIGIN}${url.pathname}${url.search}${url.hash}`;
}
