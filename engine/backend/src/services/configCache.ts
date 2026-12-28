export type ConfigCacheEnv = { SESSION_CACHE?: KVNamespace };

export type ConfigCacheFamily = "branding" | "maintcfg" | "banner" | "presence";

export const CONFIG_CACHE_TTL_SECONDS: Record<ConfigCacheFamily, number> = {
  branding: 300,
  // Variant/pricing config feeding the SO form picklists. Kept SHORT because
  // it is pricing-adjacent — note the money itself is safe regardless: SO save
  // recomputes prices server-side from the live DB (mfg-pricing-recompute
  // reads the table directly, never this HTTP cache).
  maintcfg: 120,
  banner: 300,
  presence: 15,
};

const VERSION_KEY_PREFIX = "cachev:";

export async function configCacheVersion(
  env: ConfigCacheEnv,
  family: ConfigCacheFamily,
): Promise<number | null> {
  if (!env.SESSION_CACHE) return null;
  try {
    const raw = await env.SESSION_CACHE.get(VERSION_KEY_PREFIX + family);
    if (raw == null) return 0;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

export async function bumpConfigVersion(
  env: ConfigCacheEnv,
  family: ConfigCacheFamily,
): Promise<void> {
  if (!env.SESSION_CACHE) return;
  try {
    const raw = await env.SESSION_CACHE.get(VERSION_KEY_PREFIX + family);
    const prev = raw == null ? 0 : Number(raw);
    const next = Math.max(Number.isFinite(prev) ? prev + 1 : 1, Date.now());
    await env.SESSION_CACHE.put(VERSION_KEY_PREFIX + family, String(next));
  } catch {
    /* non-fatal: TTL expiry still bounds staleness */
  }
}

/**
 * Synthetic cache-key URL for the shared Cache API tier.
 *
 * `scopeKey` is the REQUIRED scope dimension — an already-encoded query
 * fragment (e.g. `co=HOUZS`, `co=2&scope=master&asOf=2026-07-19`). It must be
 * derived from the SAME resolved value the handler uses to build the response,
 * so key and payload can never disagree. An empty scopeKey returns null (the
 * caller bypasses) rather than minting a scope-less shared key.
 *
 * The origin comes from the live request URL, so distinct hostnames
 * (prod / staging / preview) can never share an entry even if they were ever
 * served from the same zone cache. The /__config-cache/ path is never routed —
 * nothing can request it into or out of the cache except this module.
 */
export function configCacheKeyUrl(
  origin: string,
  family: ConfigCacheFamily,
  scopeKey: string,
  version: number,
): string | null {
  if (!scopeKey) return null;
  return `${origin}/__config-cache/${family}?${scopeKey}&v=${version}`;
}

export async function configCacheMatch(keyUrl: string): Promise<Response | null> {
  try {
    const hit = await caches.default.match(keyUrl);
    return hit ?? null;
  } catch {
    return null;
  }
}

export async function configCachePut(
  keyUrl: string,
  json: string,
  ttlSeconds: number,
): Promise<void> {
  try {
    await caches.default.put(
      keyUrl,
      new Response(json, {
        headers: {
          "content-type": "application/json",
          "cache-control": `public, max-age=${ttlSeconds}`,
        },
      }),
    );
  } catch {
    /* non-fatal: next request just rebuilds from the DB */
  }
}

/**
 * Turn a cached internal Response into the client-facing one. Deliberately
 * REBUILDS the header set: the internal `cache-control: public, max-age=N`
 * must not escape to the browser — these endpoints are Authorization'd and
 * company-switched via the X-Company-Id header, which browser caches do not
 * key on, so advertising cacheability client-side would recreate the exact
 * cross-company staleness this key design exists to prevent. Today's live
 * responses carry no cache-control; the hit path keeps that contract.
 */
export function toClientResponse(hit: Response): Response {
  return new Response(hit.body, {
    status: 200,
    headers: {
      "content-type": hit.headers.get("content-type") ?? "application/json",
      "x-config-cache": "hit",
    },
  });
}

export type BannerScope = "human" | "system";

export const BANNER_SCOPES: readonly BannerScope[] = ["human", "system"];

/** KV key for one user's banner snapshot under the family's current version.
 *  All three parts REQUIRED — userId AND scope are both scope dimensions, and
 *  omitting the scope would collide the human and system payloads. */
export function bannerCacheKey(
  version: number,
  userId: number,
  scope: BannerScope,
): string {
  return `banner:v${version}:u${userId}:s${scope}`;
}

export async function bustBannerForUser(
  env: ConfigCacheEnv,
  userId: number,
): Promise<void> {
  if (!env.SESSION_CACHE || !userId) return;
  try {
    const version = await configCacheVersion(env, "banner");
    if (version == null) return;
    const kv = env.SESSION_CACHE;
    await Promise.all(
      BANNER_SCOPES.map((scope) =>
        kv.delete(bannerCacheKey(version, userId, scope)),
      ),
    );
  } catch {
    /* non-fatal */
  }
}
