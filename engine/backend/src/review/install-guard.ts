// Conts only: the store review copy. Imported first by index.ts, so that nothing in the engine holds an unguarded fetch.
import { guardedFetch, type EgressPolicy } from "./fetch-guard";
import { standingIn } from "./stand-ins";

let policy: EgressPolicy | null = null;

/** Until the handler has checked its settings the policy is null and every outside call is refused. */
export function setEgressPolicy(next: EgressPolicy | null): void {
  policy = next;
}

globalThis.fetch = standingIn(guardedFetch(globalThis.fetch.bind(globalThis), () => policy), () => policy?.appOrigin ?? null);

/* The edge cache is shared by address, so the copy does not use it. */
const noCache = { match: async () => undefined, put: async () => {}, delete: async () => false };
Object.defineProperty(globalThis, "caches", {
  value: { default: noCache, open: async () => noCache },
  configurable: true,
  writable: true,
});
