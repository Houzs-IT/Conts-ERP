const TTL_MS = 20_000;
const held = new Map<string, { at: number; value: unknown }>();

export async function withListMemo<T>(key: string, compute: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  const hit = held.get(key);
  if (hit && now() - hit.at < TTL_MS) return hit.value as T;
  const value = await compute();
  held.set(key, { at: now(), value });
  return value;
}

export function clearListMemo(): void {
  held.clear();
}
