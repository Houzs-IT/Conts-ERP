/** A file fetched for the person without their asking (a screen's code on menu hover, the update bar's words). When one
 *  of these is missing the page is not loaded again for it (main.tsx): nobody pressed anything. */
let fetching = 0;

export const fetchingQuietly = (): boolean => fetching > 0;

export function quietly<T>(load: () => Promise<T>): Promise<T> {
  fetching++;
  return load().finally(() => { fetching--; });
}
