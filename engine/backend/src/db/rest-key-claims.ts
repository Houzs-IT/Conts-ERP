export type RestKeyClaims = {
  role: string | null;
  ref: string | null;
};

const b64urlToJson = (segment: string): Record<string, unknown> | null => {
  try {
    const b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const text = atob(padded);
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export function restKeyClaims(key: string | null | undefined): RestKeyClaims {
  if (!key) return { role: null, ref: null };
  const parts = key.split(".");
  if (parts.length !== 3) return { role: null, ref: null };
  const payload = b64urlToJson(parts[1]);
  if (!payload) return { role: null, ref: null };
  const role = typeof payload.role === "string" ? payload.role : null;
  const ref = typeof payload.ref === "string" ? payload.ref : null;
  return { role, ref };
}

/** Project ref from a `https://<ref>.supabase.co` URL, or null. */
export function restUrlRef(url: string | null | undefined): string | null {
  if (!url) return null;
  const m = /^https?:\/\/([a-z0-9]+)\.supabase\.(co|in)\b/i.exec(url);
  return m ? m[1] : null;
}
