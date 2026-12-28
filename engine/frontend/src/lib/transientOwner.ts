import { BROWSER_STORAGE_KEY_REGISTRY } from "./browserStorageRegistry";

/** The user id this browser tab's TRANSIENT keys belong to: the remembered list searches and filters, the way back to a
 *  list, the row last opened, and the rest classified TRANSIENT in lib/browserStorageRegistry.ts. */
export const TRANSIENT_OWNER_KEY = "conts.transientOwner.v1";

/** Called when /auth/me says who this tab is. When someone else signs in on the same browser tab, the previous person's
 *  TRANSIENT keys go, so their lists open without the last person's searches and filters (experience walk, 25 Dec
 *  2026: a shared desk handed one person's lists to the next). The same person signing in again keeps them. */
export function claimTransientStorage(userId: number): void {
  try {
    const owner = String(userId);
    if (sessionStorage.getItem(TRANSIENT_OWNER_KEY) === owner) return;
    const transient = BROWSER_STORAGE_KEY_REGISTRY.filter(
      (entry) => entry.classification === "TRANSIENT" && entry.storage.includes("sessionStorage"),
    );
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const key = sessionStorage.key(i);
      if (key && key !== TRANSIENT_OWNER_KEY && transient.some((entry) => entry.matches(key))) sessionStorage.removeItem(key);
    }
    sessionStorage.setItem(TRANSIENT_OWNER_KEY, owner);
  } catch {
    /* storage blocked: nothing was kept to hand on */
  }
}
