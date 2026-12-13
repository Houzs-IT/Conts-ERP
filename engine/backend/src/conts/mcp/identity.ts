// Conts only (Dream Crafter AI Connector): the person behind a connector token, re-checked on every call (a turned-off
// account stops at once).
import type { Env } from "../../types";
import { getUserById, type AuthUser } from "../../services/auth";
import { resolveAccessToken } from "./store";

export type McpIdentity = { tokenId: string; clientId: string; user: AuthUser };

/** The person behind a connector token, or null (unknown / expired / revoked / account turned off). */
export async function mcpIdentity(env: Env, token: string): Promise<McpIdentity | null> {
  const row = await resolveAccessToken(env.DB, token);
  if (!row) return null;
  const user = await getUserById(env, row.userId);
  if (!user || user.status !== "active") return null;
  return { tokenId: row.tokenId, clientId: row.clientId, user };
}
