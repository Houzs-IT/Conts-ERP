// Conts only (Dream Crafter AI Connector), security review 2 (13 Dec 2026): an access token lives an hour, so the
// person's right to use the connector is asked again on EVERY call, not only when a token is issued or refreshed:
// Property OS answers whether they may still connect (their account, their AI Connector approval) and with which
// Permissions chart levels, and the engine account and role are set from that answer as a sign-on would.
// The answer is kept for RECHECK_TTL_MS per token in this isolate, so a burst of calls asks once. Property OS not
// answering FAILS CLOSED: the call is refused (503), never run on the old answer.
import type { Env } from "../../types";
import type { McpIdentity } from "./identity";
import { recheckWithPropertyOs, type Recheck } from "./propertyOs";
import { revokeUserTokens } from "./store";
import { prepareAccount } from "../sso";

export const RECHECK_TTL_MS = 30_000;

export type StillAllowed = { ok: true; fresh: boolean } | { ok: false; status: 401 | 503; reason: string };

type Deps = {
  recheck: (email: string) => Promise<Recheck>;
  prepare: (r: Extract<Recheck, { ok: true }>) => Promise<{ ok: true; userId: number } | { ok: false; error: string }>;
  revoke: (userId: number) => Promise<void>;
};

const allowedUntil = new Map<string, number>();

/** Test hook: forget every kept answer. */
export function forgetRechecks(): void {
  allowedUntil.clear();
}

export async function stillAllowedWith(d: Deps, id: McpIdentity, now: number): Promise<StillAllowed> {
  const until = allowedUntil.get(id.tokenId);
  if (until !== undefined && until > now) return { ok: true, fresh: false };
  allowedUntil.delete(id.tokenId);
  const r = await d.recheck(id.user.email).catch((): Recheck => ({ ok: false, refused: false, reason: "Property OS could not be reached." }));
  if (!r.ok && !r.refused) return { ok: false, status: 503, reason: "Your access could not be checked just now (Property OS did not answer). Try again in a moment." };
  if (!r.ok) {
    await d.revoke(id.user.id);
    return { ok: false, status: 401, reason: r.reason || "This account may no longer use the AI connector." };
  }
  const prepared = await d.prepare(r).catch(() => ({ ok: false as const, error: "Your access could not be checked just now." }));
  if (!prepared.ok || prepared.userId !== id.user.id) {
    await d.revoke(id.user.id);
    return { ok: false, status: 401, reason: prepared.ok ? "This account may no longer use the AI connector." : prepared.error };
  }
  if (allowedUntil.size > 5000) allowedUntil.clear();
  allowedUntil.set(id.tokenId, now + RECHECK_TTL_MS);
  return { ok: true, fresh: true };
}

export function stillAllowed(env: Env & { CONTS_SSO_SECRET?: string; PUBLIC_APP_URL?: string }, id: McpIdentity, now: number): Promise<StillAllowed> {
  return stillAllowedWith({
    recheck: (email) => recheckWithPropertyOs(env, email),
    prepare: async (r) => {
      const p = await prepareAccount(env, r.statement, r.access);
      return p.ok ? { ok: true, userId: p.userId } : { ok: false, error: p.error };
    },
    revoke: (userId) => revokeUserTokens(env.DB, userId),
  }, id, now);
}
