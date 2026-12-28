// ----------------------------------------------------------------------------
// kv-patience — two ways not to let a person wait for the key-value store.
//
// Ported from Hookka (their PR #2065, src/api/lib/behind-reply.ts), who measured
// Cloudflare KV in Singapore on 27 Dec 2026: a key asked for lately 3-5 ms, a
// key that is not there about 185 ms, every write or delete about 345 ms. One
// database question takes 5-20 ms. Those are Hookka's numbers, not measured on
// this worker.
//
// Cloudflare keeps every read result, an absent key included, at the location
// that asked for 60 seconds (the default cacheTtl). So the slow read is the
// first one of a key after a quiet minute, and every request that arrives
// together with it; the ones after are the 3-5 ms kind.
//
// Both tools need somewhere to finish work after the answer has left, so both
// are used ONLY when the caller holds a `waitUntil`. Without one (tests, a
// caller with no request) every key-value call is awaited exactly as before:
// nothing is ever left running with nobody holding it.
// ----------------------------------------------------------------------------
/** Hands work to the runtime to finish after the answer has left. */
export type WaitUntil = (work: Promise<unknown>) => void;

/** How long a request waits for the key-value store before it stops waiting. */
export const KV_PATIENCE_MS = 40;

/** What `within` answers when the time ran out first. */
export const KV_SLOW = Symbol("kv-slow");

/**
 * The answer of `work`, or KV_SLOW when it has not come within `ms`. `work`
 * keeps running: the caller decides who holds it. Give it a promise that does
 * not reject (the key-value helpers here swallow their own errors).
 */
export async function within<T>(work: Promise<T>, ms: number = KV_PATIENCE_MS): Promise<T | typeof KV_SLOW> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      work,
      new Promise<typeof KV_SLOW>((done) => {
        timer = setTimeout(done, ms, KV_SLOW);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * This request's `waitUntil`, or undefined when the runtime supplied none
 * (c.executionCtx throws in some test harnesses). Work handed to it is logged,
 * never thrown: it runs after the answer, where nobody can catch it.
 */
export function replyWaitUntil(c: { executionCtx: { waitUntil(work: Promise<unknown>): void } }): WaitUntil | undefined {
  try {
    const ctx = c.executionCtx;
    return (work) => ctx.waitUntil(work.catch((err) => console.warn("[behind-reply]", err)));
  } catch {
    return undefined;
  }
}
