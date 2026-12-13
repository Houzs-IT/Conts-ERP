// The tier of a write route (owner's brief, 13 Dec 2026), as rules the catalog generator applies and a person reviews
// module by module. The words are generic; each system passes its own module lists, prefixes and per-route overrides
// (Conts: ../write-conts/rules.ts).
//
//   excluded  never through the connector: sign-in / OAuth / token / session, webhooks and server-to-server doors (any
//             route mounted above the staff sign-in gate), cron and internal maintenance, the connector itself,
//             dev / test / seed, and file uploads (files are handled separately).
//   high      delete / cancel / void / reverse / archive; approve / reject / confirm / post / adjust / receive (security
//             review round 2: a decision or a stock or money movement); money (payments, refunds, invoices, bills, deposits, prices,
//             payroll, commission, claims); users / roles / permissions / access / keys / password or PIN resets;
//             mass send and anything that leaves the company (email, WhatsApp, SMS, pushes to outside systems).
//   normal    everything else.
import type { Tier, WriteMethod } from "./types";

export interface TierRules {
  /** Paths never offered, by prefix, with the reason. */
  excludedPrefixes: ReadonlyArray<readonly [string, string]>;
  /** Modules where every write is high (money, people and access). */
  highModules: readonly string[];
  /** Paths where every write is high, by prefix, with the reason (outside sends, broadcasts). */
  highPrefixes: ReadonlyArray<readonly [string, string]>;
  /** Per-route decisions after review ("METHOD /path" -> tier and reason). */
  overrides: Readonly<Record<string, { tier: Tier; reason?: string }>>;
  /** When given, the ONLY routes that may be normal ("METHOD /path", reviewed one by one as low risk); every other
   *  route that is not excluded is high. A new route therefore starts high until someone reviews it. */
  normalAllow?: ReadonlySet<string>;
}

/** Segments that mark internal maintenance / dev / sync (never through the connector). */
export const INTERNAL_SEGMENT = /^(seed|seeds|test|tests|dev|debug|backfill|backfills|recompute.*|resync.*|sync.*|run-.*|cron|drain|reindex|repair.*|migrate.*|rebuild.*|refresh-all|self-heal|warm.*)$/i;
/** POST / PUT on these segments upload a file (files are handled separately). */
export const UPLOAD_SEGMENT = /^(scan-.*|upload|uploads|upload-url|presign|attachments?|photos?|files?|media|media-upload|thumb|logo|signature|slip|images?|scan|import|line-import)$/i;
/** Segments of a high-risk action. */
export const HIGH_SEGMENT =
  /^(approve.*|approval|reject.*|confirm.*|unconfirm.*|supplier-confirm|adjust.*|adjustments?|receive|receives|received|receipt|post-.*|.*-link|status|credit|release|revert|submit|apply|override|cost-anchor|cost-rates|cancel.*|void.*|reverse.*|reversal.*|archive.*|delete.*|remove.*|revoke.*|purge|wipe|write-?off|refund.*|pay|pays|payments?|payouts?|settle.*|invoice.*|bill.*|deposit.*|price.*|pricing|commission.*|payroll|salary|salaries|claims?|post|unpost|allocate.*|knock-?off|reset.*|password.*|pin|totp|permissions?|roles?|access|api-?keys?|tokens?|impersonate|send.*|email.*|whatsapp|sms|notify|broadcast|remind.*|blast|bulk.*|mass.*|push-.*|publish|outbox|autocount.*|e-?invoice.*|lhdn|submit-to-.*|track-link|survey-token|share.*|.*-share|portal-link|public-link)$/i;

export function classifyRoute(
  r: { method: WriteMethod; path: string; module: string; preAuth: boolean },
  rules: TierRules,
): { tier: Tier; reason?: string } {
  const key = `${r.method} ${r.path}`;
  const o = rules.overrides[key] as { tier: Tier; reason?: string } | undefined;
  if (o) return o;
  if (r.preAuth) return { tier: "excluded", reason: "mounted outside the staff sign-in: a public, webhook or server-to-server door" };
  const hit = rules.excludedPrefixes.find(([p]) => r.path === p || r.path.startsWith(p + "/"));
  if (hit) return { tier: "excluded", reason: hit[1] };
  const statics = r.path.split("/").filter((s) => s && !s.startsWith(":") && s !== "*");
  if (statics.some((s) => INTERNAL_SEGMENT.test(s))) return { tier: "excluded", reason: "internal maintenance, sync or dev endpoint" };
  if ((r.method === "POST" || r.method === "PUT") && statics.slice(2).some((s) => UPLOAD_SEGMENT.test(s))) {
    return { tier: "excluded", reason: "file upload or import (files are handled separately)" };
  }
  if (r.method === "DELETE") return { tier: "high", reason: "deletes" };
  if (rules.highModules.includes(r.module)) return { tier: "high", reason: "money, people or access module" };
  const highHit = rules.highPrefixes.find(([p]) => r.path === p || r.path.startsWith(p + "/"));
  if (highHit) return { tier: "high", reason: highHit[1] };
  const word = statics.slice(2).find((s) => HIGH_SEGMENT.test(s));
  if (word) return { tier: "high", reason: `"${word}": money, cancelling, approving, stock, access or sending outside` };
  if (rules.normalAllow && !rules.normalAllow.has(key)) return { tier: "high", reason: "not on the reviewed low-risk list, so treated as high" };
  return { tier: "normal" };
}
