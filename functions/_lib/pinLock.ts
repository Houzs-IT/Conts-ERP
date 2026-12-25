/**
 * When wrong PINs stop a sign-in. An employee ID is a short number anyone can count through, so a lock on the account
 * alone lets a stranger lock every worker out. The connection the wrong PINs came from is stopped first; the account as
 * a whole only after many more, and even then not for a connection its owner has signed in from.
 * Pure: unit-tested in src/lib/pinLock.test.mjs. Read and applied in signIn.ts.
 */

/** Wrong PINs from everywhere together that lock the account itself, as a multiple of the setting for one connection. */
export const ACCOUNT_LOCK_FACTOR = 4;

/** The network an address belongs to: an IPv4 address itself, an IPv6 one its first four groups (one home or phone). */
export function networkOf(ip: string | null | undefined): string | null {
  const v = (ip ?? '').trim().toLowerCase();
  if (!v) return null;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return mapped[1];
  if (!v.includes(':')) return v;
  const [head, tail] = v.split('::');
  const a = head ? head.split(':') : [];
  const b = tail ? tail.split(':') : [];
  const groups = v.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a;
  return groups.slice(0, 4).map(g => g.replace(/^0+(?=.)/, '')).join(':');
}

export interface PinTries {
  /** The connection asking now. Null: unknown. */
  ip: string | null;
  /** Addresses of the wrong PINs for this account inside the window. Null: no sign-in record to read. */
  wrongFrom: readonly (string | null)[] | null;
  /** Addresses this account has signed in from lately. */
  goodFrom: readonly (string | null)[];
  /** Wrong PINs counted on the account since it was last unlocked or signed in to. */
  failedAttempts: number;
  accountLocked: boolean;
  maxAttempts: number;
}

/** 'connection': too many from here. 'account': the whole account is locked. Null: go ahead. */
export function pinRefusal(t: PinTries): 'connection' | 'account' | null {
  const here = networkOf(t.ip);
  if (!here || !t.wrongFrom) return t.accountLocked ? 'account' : null;
  // An unlock, a New PIN or a good sign-in puts failedAttempts back to 0, and with it opens every connection again.
  const fromHere = t.wrongFrom.filter(x => networkOf(x) === here).length;
  if (fromHere >= t.maxAttempts && t.failedAttempts >= t.maxAttempts) return 'connection';
  return t.accountLocked && !t.goodFrom.some(x => networkOf(x) === here) ? 'account' : null;
}
