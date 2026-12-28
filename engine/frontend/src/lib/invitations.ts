import type { Invitation } from "../types";

/** Expiring-soon window for a pending invitation (2 days). */
export const INVITE_EXPIRING_SOON_MS = 2 * 24 * 60 * 60 * 1000;

/**
 * Expiry bucket for an invitation — drives the status badge and row dimming
 * on BOTH surfaces (desktop Team.tsx table, mobile MobileInvitations card).
 */
export function inviteExpiry(inv: Invitation): "expired" | "expiring" | "pending" {
  const ms = new Date(inv.expires_at).getTime() - Date.now();
  if (ms < 0) return "expired";
  if (ms < INVITE_EXPIRING_SOON_MS) return "expiring";
  return "pending";
}

/** Copies an invitation link the server replied (only when its email did not go). False when the browser refuses:
 *  the caller then shows the link, because it cannot be read again later. */
export async function copyInviteLink(link: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(link);
    return true;
  } catch {
    return false;
  }
}
