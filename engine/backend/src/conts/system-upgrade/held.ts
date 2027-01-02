// What arrives from outside while the system is closed and is not sent again by its sender. The sender is told
// "received" only once the item lies encrypted in the file store; if that fails it is refused. No database here.
//
//   system-upgrade/<CODE>/held/<arrival>-<id>    waiting, in order of arrival
//   system-upgrade/<CODE>/failed/<arrival>-<id>  did not go in after five tries: counted for a person, tried once an hour
import { upgradeKey, type UpgradeHome } from "./state";

const TRIES = 5;
const AGAIN_MS = 60 * 60_000;
const LEASE_MS = 2 * 60_000;
const MOST_PER_ROUND = 50;
/** Servers still remembering "closed" may put something in the box for this long after the opening. */
const LATE_MS = 5 * 60_000;
const LOOK_AGAIN_MS = 15_000;
const COUNTS_KEPT_MS = 10_000;

export const box = (code: string, which: "held" | "failed"): string => upgradeKey(code, `${which}/`);

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text), out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}
const textOf = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

/** The highest number locks; every number opens. */
export function holdKeys(home: UpgradeHome): Map<number, Uint8Array<ArrayBuffer>> {
  const keys = new Map<number, Uint8Array<ArrayBuffer>>();
  for (const part of (home.SYSTEM_UPGRADE_HOLD_KEYS ?? "").split(",")) {
    const m = /^(\d{1,4}):([A-Za-z0-9+/]{43}=)$/.exec(part.trim());
    if (m) keys.set(Number(m[1]), bytesOf(m[2]));
  }
  return keys;
}

const cipher = (key: Uint8Array<ArrayBuffer>, use: "encrypt" | "decrypt") => crypto.subtle.importKey("raw", key, "AES-GCM", false, [use]);
const locked = (iv: Uint8Array<ArrayBuffer>, id: string) => ({ name: "AES-GCM", iv, additionalData: new TextEncoder().encode(id) });

function files(home: UpgradeHome): R2Bucket {
  if (!home.files) throw new Error("no file store");
  return home.files;
}

/** Keeps one item. Resolves only once the file store has confirmed it; throws when it cannot be kept. */
export async function hold(home: UpgradeHome, code: string, body: ArrayBuffer): Promise<void> {
  const keys = holdKeys(home);
  const k = Math.max(...keys.keys());
  const key = keys.get(k);
  if (!key) throw new Error("SYSTEM_UPGRADE_HOLD_KEYS is not set");
  const at = new Date().toISOString();
  const id = `${at}-${crypto.randomUUID()}`;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(locked(iv, id), await cipher(key, "encrypt"), body);
  await files(home).put(box(code, "held") + id, data, { customMetadata: { k: String(k), iv: textOf(iv), at, tries: "0" } });
  counted.delete(code);
}

async function open(home: UpgradeHome, id: string, object: R2ObjectBody): Promise<ArrayBuffer> {
  const { k, iv } = object.customMetadata ?? {};
  const key = holdKeys(home).get(Number(k));
  if (!key) throw new Error(`key ${Number(k)} is not in SYSTEM_UPGRADE_HOLD_KEYS`);
  return crypto.subtle.decrypt(locked(bytesOf(iv), id), await cipher(key, "decrypt"), await object.arrayBuffer());
}

async function count(home: UpgradeHome, prefix: string): Promise<number> {
  let n = 0;
  for (let cursor: string | undefined; ; ) {
    const page: R2Objects = await files(home).list({ prefix, cursor });
    n += page.objects.length;
    if (!page.truncated || n >= 20_000) return n;
    cursor = page.cursor;
  }
}

const counted = new Map<string, { at: number; held: number; failed: number }>();

/** How many wait and how many need a person. Null: the file store does not answer, never "nothing waits". */
export async function heldCounts(home: UpgradeHome, code: string): Promise<{ held: number; failed: number } | null> {
  const known = counted.get(code);
  if (known && Date.now() - known.at < COUNTS_KEPT_MS) return { held: known.held, failed: known.failed };
  try {
    const [held, failed] = await Promise.all([count(home, box(code, "held")), count(home, box(code, "failed"))]);
    counted.set(code, { at: Date.now(), held, failed });
    return { held, failed };
  } catch {
    return null;
  }
}

/** Something that came in earlier still waits: what comes now joins it, so that nothing is handled out of order. */
export async function anyHeld(home: UpgradeHome, code: string, changedAt: number): Promise<boolean> {
  if (emptySince.get(code) === changedAt) return false;
  try {
    return (await files(home).list({ prefix: box(code, "held"), limit: 1 })).objects.length > 0;
  } catch (e) {
    console.error("[system-upgrade] the box could not be looked at: handling this one now", e instanceof Error ? e.message : e);
    return false;
  }
}

/** Runs `work` on one server at a time, with `pause` between rounds; the others do nothing. `keep` asks for two more minutes; false: stop now. */
export async function underLease(home: UpgradeHome, code: string, work: (keep: () => Promise<boolean>) => Promise<void>, pause = LOOK_AGAIN_MS): Promise<void> {
  const key = upgradeKey(code, "putting-back.json");
  const write = (until: number, onlyIf: R2Conditional) => files(home).put(key, JSON.stringify({ until }), { onlyIf });
  const object = await files(home).get(key);
  if (object && (await object.json<{ until: number }>()).until > Date.now()) return;
  const first = await write(Date.now() + LEASE_MS, object ? { etagMatches: object.etag } : { etagDoesNotMatch: "*" });
  if (!first) return;
  const mine = { etag: first.etag };
  try {
    await work(async () => {
      const next = await write(Date.now() + LEASE_MS, { etagMatches: mine.etag });
      if (next) mine.etag = next.etag;
      return next !== null;
    });
  } finally {
    counted.delete(code);
    await write(Date.now() + pause, { etagMatches: mine.etag });
  }
}

/** `at` is when it arrived. Anything thrown means it did not go in. */
export type PutBack = (body: ArrayBuffer, at: string) => Promise<void>;

/** Puts one item back; an item leaves the box only when its work has finished. False: it did not go in. */
async function putOne(home: UpgradeHome, code: string, from: "held" | "failed", id: string, putBack: PutBack): Promise<boolean> {
  const key = box(code, from) + id;
  const object = await files(home).get(key);
  if (!object) return true;
  const meta = object.customMetadata ?? {};
  const copy = object.size;
  try {
    await putBack(await open(home, id, object), meta.at);
    await files(home).delete(key);
    return true;
  } catch (e) {
    const tries = Number(meta.tries) + 1;
    console.error(`[system-upgrade] a kept item of ${copy} bytes did not go in, try ${tries}`, e instanceof Error ? e.message : e);
    const again = await files(home).get(key);
    if (again) {
      const to = from === "failed" || tries >= TRIES ? "failed" : "held";
      await files(home).put(box(code, to) + id, await again.arrayBuffer(), { customMetadata: { ...meta, tries: String(tries) } });
      if (to !== from) await files(home).delete(key);
    }
    return false;
  }
}

/** One round, oldest first. It stops at an item that does not go in, so that later ones do not pass it. */
export async function putBackRound(home: UpgradeHome, code: string, stillOpen: () => Promise<boolean>, putBack: PutBack): Promise<void> {
  const [held, failed] = await Promise.all([
    files(home).list({ prefix: box(code, "held"), limit: MOST_PER_ROUND }),
    files(home).list({ prefix: box(code, "failed"), limit: MOST_PER_ROUND }),
  ]);
  const due = [
    ...held.objects.map((o) => ({ from: "held" as const, id: o.key.slice(box(code, "held").length) })),
    ...failed.objects.filter((o) => Date.now() - o.uploaded.getTime() >= AGAIN_MS).map((o) => ({ from: "failed" as const, id: o.key.slice(box(code, "failed").length) })),
  ];
  if (!due.length) return;
  await underLease(home, code, async (keep) => {
    for (const { from, id } of due) {
      if (!(await stillOpen()) || !(await keep())) return;
      if (!(await putOne(home, code, from, id, putBack)) && from === "held") return;
    }
  });
}

const emptySince = new Map<string, number>();
const lookedAt = new Map<string, number>();

/** True when it is time for this server to look into the box after an opening. `changedAt` is that opening. */
export function timeToLook(code: string, changedAt: number): boolean {
  const now = Date.now();
  if (emptySince.get(code) === changedAt || now - (lookedAt.get(code) ?? 0) < LOOK_AGAIN_MS) return false;
  lookedAt.set(code, now);
  return true;
}

/** Remembers that nothing is left from before this opening, so that normal work never looks again. */
export async function rememberIfEmpty(home: UpgradeHome, code: string, changedAt: number): Promise<void> {
  if (Date.now() <= changedAt + LATE_MS) return;
  const left = await heldCounts(home, code);
  if (left && left.held + left.failed === 0) emptySince.set(code, changedAt);
}

/** For tests: a server that has just started. */
export function forgetHeld(): void {
  counted.clear();
  emptySince.clear();
  lookedAt.clear();
}
