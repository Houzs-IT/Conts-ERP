import { sentOff } from "../../lib/onTheWay";
export async function callGuestApi<T>(path: string, init?: RequestInit): Promise<T> {
  const arrived = sentOff(!!init?.method && init.method !== "GET");
  const response = await fetch(`/api/public/meetings${path}`, { ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } }).then(
    r => { arrived(r.ok); return r; },
    (e: unknown) => { arrived(false); throw e; },
  );
  let body: (T & { error?: string }) | null = null;
  try {
    body = (await response.json()) as T & { error?: string };
  } catch {
    // Not JSON (a gateway page): a failure, never an empty result.
  }
  if (!response.ok || !body) throw new Error(body?.error ?? "Something went wrong. Please try again.");
  return body;
}
