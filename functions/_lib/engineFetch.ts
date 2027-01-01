/** Calls to the supply chain engine. Apart from systemUpgrade.ts, so that a caller does not load the whole switch. */
import { TESTER_HEADER } from '../../engine/backend/src/conts/system-upgrade/door';
// @ts-expect-error -- node:async_hooks comes from the nodejs_compat flag (wrangler.toml); the project has no @types/node.
import { AsyncLocalStorage as ALS } from 'node:async_hooks';

interface Pass { run<R>(pass: string, fn: () => R): R; getStore(): string | undefined }
/** The code of the tester whose request is being answered. */
export const tester: Pass = new ALS();

/** A call to the supply chain engine. During maintenance a tester's call carries their code, or the engine refuses it. */
export function engineFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const pass = tester.getStore();
  if (!pass) return fetch(url, init);
  const headers = new Headers(init.headers);
  headers.set(TESTER_HEADER, pass);
  return fetch(url, { ...init, headers });
}
