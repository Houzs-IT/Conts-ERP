/** `download` for a file link that may point anywhere. In the phone app it saves the file instead of replacing the app
 *  with it, but only for a file on our own site: the app cannot fetch another site's file, so that one stays a plain link. */
export const linkDownload = (url: string): '' | undefined =>
  window.Capacitor && (/^\/(?!\/)/.test(url) || url.startsWith(`${window.location.origin}/`)) ? '' : undefined;
