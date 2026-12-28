export const BUILD_ID: string =
  (typeof document !== 'undefined' && document.querySelector<HTMLMetaElement>('meta[name="conts-build-id"]')?.content) || '';
