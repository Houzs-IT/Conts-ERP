/* A long pick sent to a bulk endpoint in small groups, one group after another (owner, 26 Dec 2026: applying one date to
   50 production orders "seemed to hang"). Each group is a short request the server answers well inside the browser's
   30-second wait, the screen can count progress between groups, and a stop part-way says exactly how far it got instead
   of the old "Nothing was changed", which was untrue once the server had saved the first orders. */

export interface GroupRun<T> {
  /** One answer per group the server answered, in order. */
  results: T[];
  /** How many ids were in those answered groups: ids.slice(sent) were not confirmed. */
  sent: number;
  /** Why it stopped, or null when every group was answered. */
  error: unknown;
}

export async function sendInGroups<T>(
  ids: readonly string[],
  size: number,
  send: (group: string[]) => Promise<T>,
  onProgress?: (sent: number) => void,
): Promise<GroupRun<T>> {
  if (!Number.isInteger(size) || size < 1) throw new Error(`sendInGroups: size must be an integer >= 1, got ${size}`);
  const results: T[] = [];
  let sent = 0;
  for (let i = 0; i < ids.length; i += size) {
    const group = ids.slice(i, i + size);
    try {
      results.push(await send(group));
    } catch (error) {
      return { results, sent, error };
    }
    sent += group.length;
    onProgress?.(sent);
  }
  return { results, sent, error: null };
}
