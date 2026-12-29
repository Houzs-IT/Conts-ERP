// Conts only: the store review copy's settings. The engine is handed an env built from an allow list; a setting not
// listed here never reaches it.
import { restKeyClaims } from "../db/rest-key-claims";
import type { Env } from "../types";
import type { EgressPolicy } from "./fetch-guard";

/** The copy's own settings, on top of the engine's: the one database project it may use and its own sign-on secret. */
export type ReviewBindings = Env & {
  REVIEW_PROJECT_REF?: string;
  REVIEW_SSO_SECRET?: string;
  SESSION_SIGNING_KEY?: string;
  CONTS_SSO_SECRET?: string;
};

/** The settings the engine is given as they are. */
export const KEPT = [
  "HYPERDRIVE",
  "SESSION_CACHE",
  "POD_BUCKET",
  "SO_ITEM_PHOTOS",
  "PUBLIC_ASSETS",
  "SLIPS",
  "SUPABASE_URL",
  "SUPABASE_SERVICE_ROLE_KEY",
  "SESSION_SIGNING_KEY",
  "PUBLIC_APP_URL",
] as const satisfies ReadonlyArray<keyof ReviewBindings>;

const REQUIRED = [...KEPT, "REVIEW_PROJECT_REF", "REVIEW_SSO_SECRET"] as const;

/** Settings that only a live Worker has. Finding one means this is not set up as a copy, so it serves nothing. */
export const LIVE_ONLY = [
  "CONTS_SSO_SECRET",
  "CONTS_CRON_SECRET",
  "DATABASE_URL",
  "DASHBOARD_API_KEY",
  "CONNECT_SERVICE_TOKEN",
  "RESEND_API_KEY",
  "ANTHROPIC_API_KEY",
  "GOOGLE_MAPS_API_KEY",
  "HINLIM_API_USER",
  "HINLIM_API_PASSWORD",
  "IT_HUB_URL",
  "IT_HUB_API_KEY",
  "IR_CRM_URL",
  "IR_CRM_KEY",
  "AC_SYNC_URL",
  "AC_SYNC_KEY",
  "AUTOCOUNT_API_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "APNS_PRIVATE_KEY",
  "SENTRY_DSN",
  "MAIL_INBOUND_SECRET",
] as const;

/** Switches the copy sets itself, whatever the dashboard says. */
export const FIXED = {
  AUTOCOUNT_SYNC_DISABLED: "true",
  AUTOCOUNT_API_URL: "https://autocount.invalid/",
  AUTOCOUNT_API_KEY: "",
  SESSION_FALLBACK_ENABLED: "false",
  HOUZS_OWNS_2990: "true",
  COSTING_DISPLAY_ENABLED: "true",
  EMAIL_FROM: "The Conts <noreply@theconts.com>",
  MAIL_EXTRA_DOMAINS: "dreamcrafter.my",
  SO_ITEM_PHOTOS_BUCKET_NAME: "conts-store-review",
} as const;

/** Where staff work: links printed by the copy must not point there. */
const LIVE_HOSTS = /(^|\.)(theconts\.com|dreamcrafter\.my)$|(^|\.)(theconts-os|theconts-scm|theconts-scm-live)\.pages\.dev$/;

export function reviewEnv(env: ReviewBindings): Env {
  const kept = Object.fromEntries(KEPT.map((name) => [name, env[name]]));
  return { ...kept, ...FIXED, CONTS_SSO_SECRET: env.REVIEW_SSO_SECRET, SIGN_IN_SITE_URL: env.PUBLIC_APP_URL } as unknown as Env;
}

const appHostOf = (url: string | undefined): URL | null => {
  try {
    const u = new URL(url ?? "");
    return u.protocol === "https:" && u.pathname === "/" && !u.search && !u.username ? u : null;
  } catch {
    return null;
  }
};

/** Why the settings cannot be served with; empty when they can. Names only, never values. */
export function settingsProblems(env: ReviewBindings): string[] {
  const all = env as unknown as Record<string, unknown>;
  const problems = [
    ...REQUIRED.filter((name) => !env[name]).map((name) => `${name} is not set`),
    ...LIVE_ONLY.filter((name) => all[name]).map((name) => `${name} is a live setting and must not be set`),
  ];
  if (problems.length) return problems;
  const ref = env.REVIEW_PROJECT_REF ?? "";
  if (!/^[a-z0-9]{20}$/.test(ref)) problems.push("REVIEW_PROJECT_REF is not a project ref");
  if (env.SUPABASE_URL !== `https://${ref}.supabase.co`) problems.push("SUPABASE_URL is not the review project");
  /* A key of the older kind is a token that names its project and role; a newer sb_secret_ key names neither, so it is
     proved by what it reads (proof.ts). */
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  const claims = restKeyClaims(key);
  if (claims.role === null && claims.ref === null) {
    if (!key.startsWith("sb_secret_")) problems.push("the REST key is not a service key");
  } else {
    if (claims.ref !== ref) problems.push("the REST key belongs to another project");
    if (claims.role !== "service_role") problems.push("the REST key is not a service key");
  }
  if ((env.REVIEW_SSO_SECRET ?? "").length < 32) problems.push("REVIEW_SSO_SECRET is too short");
  if ((env.SESSION_SIGNING_KEY ?? "").length < 16) problems.push("SESSION_SIGNING_KEY is too short");
  const app = appHostOf(env.PUBLIC_APP_URL);
  if (!app) problems.push("PUBLIC_APP_URL is not an https site address");
  else if (LIVE_HOSTS.test(app.hostname)) problems.push("PUBLIC_APP_URL is a live address");
  return problems;
}

export function egressPolicy(env: ReviewBindings): EgressPolicy {
  return { restOrigin: new URL(env.SUPABASE_URL).origin, appOrigin: new URL(env.PUBLIC_APP_URL ?? "").origin };
}
