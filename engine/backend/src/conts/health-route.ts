// Conts only: GET /api/conts-health, what the engine knows of its own health, for the details Property OS sends to IT
// Support every 5 minutes (functions/_lib/healthDetails.ts). Server to server, like /api/conts-mail-waiting: a one-minute
// statement signed with the single sign-on secret and marked aud 'health', so no other statement passes here and this one
// passes nowhere else. It reads only, and names no person.
//
// The stock check reads every stock movement, so it runs once a night (02:00 to 05:00 Malaysia time) after the answer has
// gone, and its result is kept in SESSION_CACHE. In the day only that kept result is read.
import { Hono } from "hono";
import type { Env } from "../types";
import { getSupabaseService, isSupabaseConfigured } from "../db/supabase";
import { sessionSigningSecret } from "../services/session-pass";
import { reconcileLedger, type ReconcileResult } from "../scm/lib/reconcile-ledger";

type ContsEnv = Env & { CONTS_SSO_SECRET?: string };

const MAX_AGE_MS = 60_000;
const READ_MS = 3_000;
const SLOW_MS = 2_000;
const DAY_MS = 86_400_000;
const ROWS_MAX = 100;
const STOCK_KEY = "conts:health:stock-check";
const STOCK_TRIED_KEY = "conts:health:stock-check-tried";
const NIGHT_HOURS_UTC = [18, 19, 20];
const STOCK_AGAIN_MS = 12 * 3_600_000;

const enc = new TextEncoder();
const fromB64url = (v: string) => Uint8Array.from(atob(v.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

/** `base64url(JSON).base64url(HMAC-SHA256)` marked aud 'health', at most a minute old. */
export async function verifyHealthAssertion(secret: string, token: string, now = Date.now()): Promise<boolean> {
  const [body, sig] = token.split(".");
  if (!body || !sig) return false;
  try {
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("HMAC", key, fromB64url(sig), enc.encode(body)))) return false;
    const a = JSON.parse(new TextDecoder().decode(fromB64url(body))) as { aud?: unknown; exp?: unknown };
    return a.aud === "health" && typeof a.exp === "number" && a.exp >= now && a.exp <= now + MAX_AGE_MS;
  } catch {
    return false;
  }
}

export interface KeptStockCheck { at: string; total: number; items: { kind: string; number: string }[] }

export const keepStockCheck = (r: ReconcileResult): KeptStockCheck => ({
  at: r.asOf, total: r.issueCount, items: r.issues.slice(0, ROWS_MAX).map((i) => ({ kind: i.docType, number: i.docNo })),
});

export const stockCheckDue = (kept: KeptStockCheck | null, now: number): boolean =>
  NIGHT_HOURS_UTC.includes(new Date(now).getUTCHours()) && (!kept || now - Date.parse(kept.at) > STOCK_AGAIN_MS);

const within = <T>(ms: number, work: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("no answer in time")), ms); });
  return Promise.race([work, late]).finally(() => { if (timer !== null) clearTimeout(timer); });
};

/** One read: its answer and how long it took, or null when it failed or was too slow. */
async function read<T>(what: string, work: () => Promise<T>): Promise<{ value: T; ms: number } | null> {
  const started = Date.now();
  try {
    return { value: await within(READ_MS, work()), ms: Date.now() - started };
  } catch (e) {
    console.error(`[conts-health ${what}]`, e instanceof Error ? e.message : e);
    return null;
  }
}

async function checkStockTonight(env: Env): Promise<void> {
  // Written first, so a check that fails is tried again in an hour, not every 5 minutes.
  await env.SESSION_CACHE?.put(STOCK_TRIED_KEY, "1", { expirationTtl: 3600 });
  try {
    // company-scope: both companies on purpose, a count for IT as the old System health page had it.
    const kept = keepStockCheck(await reconcileLedger(getSupabaseService(env), null));
    await env.SESSION_CACHE?.put(STOCK_KEY, JSON.stringify(kept), { expirationTtl: 7 * 86_400 });
  } catch (e) {
    console.error("[conts-health stock check]", e instanceof Error ? e.message : e);
  }
}

const app = new Hono<{ Bindings: ContsEnv }>();

app.get("/", async (c) => {
  const secret = c.env.CONTS_SSO_SECRET;
  if (!secret || secret.length < 32) return c.json({ error: "not_configured", message: "The health check is not set up on this server." }, 503);
  if (!(await verifyHealthAssertion(secret, c.req.header("x-conts-health") ?? ""))) {
    return c.json({ error: "not_verified", message: "The request could not be verified." }, 401);
  }
  c.header("Cache-Control", "no-store");
  const now = Date.now();
  const linked = isSupabaseConfigured(c.env);
  const [data, files, stock] = await Promise.all([
    linked
      ? read("data service", async () => {
        const { error } = await getSupabaseService(c.env).from("suppliers").select("id").limit(1);
        if (error) throw new Error(error.message);
      })
      : null,
    read("file storage", () => c.env.SO_ITEM_PHOTOS.head("health:probe")),
    read("kept stock check", async () => (await c.env.SESSION_CACHE?.get<KeptStockCheck>(STOCK_KEY, "json")) ?? null),
  ]);
  const since = new Date(now - DAY_MS).toISOString();
  // company-scope: IT's list across both companies: page, error and counts, no name.
  const errors = data && data.ms < SLOW_MS
    ? await read("screen errors", async () => (await c.env.DB.prepare(
      `SELECT MAX(message) AS message, MAX(route) AS route, SUM(count) AS n, COUNT(DISTINCT user_id) AS people,
              MAX(last_seen_at) AS last_at, COUNT(*) OVER () AS total
         FROM client_errors WHERE last_seen_at >= ? GROUP BY dedup_hash
        ORDER BY CASE WHEN MAX(message) LIKE '[%' THEN 1 ELSE 0 END, n DESC LIMIT ${ROWS_MAX}`,
    ).bind(since).all<{ message: string; route: string; n: number; people: number; last_at: string; total: number }>()).results)
    : null;
  const kept = stock?.value ?? null;
  if (linked && stock && data && data.ms < SLOW_MS && stockCheckDue(kept, now)) {
    const tried = await read("stock check tried", async () => c.env.SESSION_CACHE?.get(STOCK_TRIED_KEY));
    if (tried && !tried.value) c.executionCtx.waitUntil(checkStockTonight(c.env));
  }
  return c.json({
    data: { ok: !!data, ms: data?.ms ?? null },
    files: { ok: !!files, ms: files?.ms ?? null },
    ai_key: !!c.env.ANTHROPIC_API_KEY,
    signed_sessions: sessionSigningSecret(c.env) !== null,
    errors: errors && {
      total: Number(errors.value[0]?.total ?? 0),
      rows: errors.value.map((r) => ({ message: r.message, route: r.route, count: Number(r.n), people: Number(r.people), last_at: r.last_at })),
    },
    stock: kept,
  });
});

export default app;
