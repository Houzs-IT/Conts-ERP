import type { Invitation } from "../types";

export const INVITE_EXPIRING_SOON_MS = 2 * 24 * 60 * 60 * 1000;

export function inviteExpiry(inv: Invitation): "expired" | "expiring" | "pending" {
  const ms = new Date(inv.expires_at).getTime() - Date.now();
  if (ms < 0) return "expired";
  if (ms < INVITE_EXPIRING_SOON_MS) return "expiring";
  return "pending";
}

export function inviteLink(inv: Invitation): string {
  return inv.invite_url || `${window.location.origin}/#invite=${inv.token}`;
}
