/** A file fetched for the person without their asking (a screen's code on menu hover, the update bar's words). When one
 *  of these is missing the page is not loaded again for it (main.tsx): nobody pressed anything. A screen's code is
 *  marked with its address: once the person has opened that screen, they have asked for it. */
const fetching: { screen: string | null }[] = [];

export const fetchingQuietly = (address: string): boolean => fetching.length > 0 && !fetching.some(f => f.screen === address);

export function quietly<T>(load: () => Promise<T>, screen: string | null): Promise<T> {
  const mark = { screen };
  fetching.push(mark);
  return load().finally(() => { fetching.splice(fetching.indexOf(mark), 1); });
}
