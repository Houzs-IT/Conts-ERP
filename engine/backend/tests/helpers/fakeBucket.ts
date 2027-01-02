type Cond = { etagMatches?: string; etagDoesNotMatch?: string };
interface Kept { bytes: Uint8Array<ArrayBuffer>; etag: string; customMetadata: Record<string, string>; uploaded: Date }

/** R2 as the maintenance switch uses it. */
export function fakeBucket() {
  const files = new Map<string, Kept>();
  const state = { down: false, n: 0 };
  const check = () => { if (state.down) throw new Error("file store down"); };
  const about = (key: string, f: Kept) => ({ key, etag: f.etag, size: f.bytes.length, uploaded: f.uploaded, customMetadata: f.customMetadata });
  const bucket = {
    async get(key: string) {
      check();
      const f = files.get(key);
      const text = () => new TextDecoder().decode(f?.bytes);
      return f ? { ...about(key, f), text: async () => text(), json: async () => JSON.parse(text()) as unknown, arrayBuffer: async () => f.bytes.slice().buffer } : null;
    },
    async put(key: string, value: string | ArrayBuffer, options?: { onlyIf?: Cond; customMetadata?: Record<string, string> }) {
      check();
      const f = files.get(key);
      if (options?.onlyIf?.etagMatches !== undefined && f?.etag !== options.onlyIf.etagMatches) return null;
      if (options?.onlyIf?.etagDoesNotMatch === "*" && f) return null;
      const bytes = typeof value === "string" ? new TextEncoder().encode(value) : new Uint8Array(value.slice(0));
      const kept = { bytes, etag: `e${++state.n}`, customMetadata: options?.customMetadata ?? {}, uploaded: new Date() };
      files.set(key, kept);
      return about(key, kept);
    },
    async delete(keys: string | string[]) {
      check();
      for (const key of [keys].flat()) files.delete(key);
    },
    async list(options: { prefix?: string; limit?: number }) {
      check();
      const keys = [...files.keys()].filter((k) => k.startsWith(options.prefix ?? "")).sort();
      return { objects: keys.slice(0, options.limit ?? 1000).map((key) => about(key, files.get(key)!)), truncated: false };
    },
  };
  const keys = (part: string) => [...files.keys()].filter((k) => k.includes(part)).sort();
  return { bucket: bucket as unknown as R2Bucket, files, state, keys };
}
