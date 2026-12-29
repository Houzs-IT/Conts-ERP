// Conts only: the store review copy. The one outside address it may call is the REST API of its own database project.
/** `restOrigin` is where calls may go. `appOrigin` is the copy's own screens address: nothing is sent to it, the
 *  stand-ins answer the calls the engine would make back to the app (stand-ins/index.ts). */
export type EgressPolicy = { restOrigin: string; appOrigin: string };

const REST_PREFIX = "/rest/v1/";
const SCHEMAS = new Set(["scm", "public"]);

function refusal(request: Request, policy: EgressPolicy | null): string | null {
  if (!policy) return "outside calls are not set up";
  const url = new URL(request.url);
  if (url.protocol !== "https:" || url.username || url.password) return "only plain https addresses";
  if (/%2f|%5c/i.test(url.pathname)) return "an encoded separator in the path";
  if (url.origin !== policy.restOrigin) return "an unknown host";
  if (!url.pathname.startsWith(REST_PREFIX)) return "only the REST API of the review project";
  for (const header of ["accept-profile", "content-profile"]) {
    const schema = request.headers.get(header);
    if (schema !== null && !SCHEMAS.has(schema)) return "a database schema the copy does not use";
  }
  return null;
}

/** `fetch` that sends only what the policy allows and never follows a redirect. Everything else throws. */
export function guardedFetch(send: typeof fetch, policy: () => EgressPolicy | null): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const why = refusal(request, policy());
    if (why) throw new TypeError(`[review] outside call refused: ${why} (${new URL(request.url).host})`);
    return send(new Request(request, { redirect: "manual" }));
  }) as typeof fetch;
}
