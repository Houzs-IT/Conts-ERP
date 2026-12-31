/** A file fetched for the person without their asking (a screen's code on menu hover, the update bar's words). When one
 *  of these is missing the page is not loaded again for it (main.tsx): nobody pressed anything. Once the person has
 *  opened another screen, a missing file may be one they asked for. */
const fetching: { screen: string | null; from: string }[] = [];

export const fetchingQuietly = (address: string): boolean =>
  fetching.some(f => f.from === address) && !fetching.some(f => f.screen === address);

/** `screen`: the address whose code is fetched, or null. `from`: the address the person is on. */
export function quietly<T>(load: () => Promise<T>, screen: string | null, from: string): Promise<T> {
  const mark = { screen, from };
  fetching.push(mark);
  return load().finally(() => { fetching.splice(fetching.indexOf(mark), 1); });
}
