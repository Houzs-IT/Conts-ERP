/* The last project list this person saw, kept in the browser so the list opens at once and refreshes behind it (owner,
   11 Nov 2026: "loading 很久, 线慢的时候"). Keyed by user and company (lib/storageIdentity), never shared between people.
   Best effort: a full or blocked storage just means the list waits for the server as before. */

import { BUILD_ID } from "../../lib/buildId";
import { identityStorageKey } from "../../lib/storageIdentity";

const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

export function readBoardCache<T>(name: string): { data: T; at: number } | null {
  try {
    const key = identityStorageKey(`board-cache:v1:${name}`);
    if (!key) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isFreshCopy(parsed)) return null;
    return { data: parsed.data as T, at: parsed.at };
  } catch {
    return null;
  }
}

// A copy saved by another build may not match this build's list shape, and drawing it blanks the page: only this build's own copy is used.
function isFreshCopy(parsed: unknown): parsed is { at: number; build: string; data: unknown } {
  if (typeof parsed !== "object" || parsed === null || !("at" in parsed) || !("build" in parsed) || !("data" in parsed)) return false;
  return typeof parsed.at === "number" && Date.now() - parsed.at <= MAX_AGE_MS && parsed.build === BUILD_ID;
}

export function writeBoardCache<T>(name: string, data: T): void {
  try {
    const key = identityStorageKey(`board-cache:v1:${name}`);
    if (key) window.localStorage.setItem(key, JSON.stringify({ at: Date.now(), build: BUILD_ID, data }));
  } catch {
    /* storage full or blocked: the next visit loads from the server */
  }
}
