// Session and password-reset tokens are stored as a SHA-256 hash (security finding DC-08, 15 Dec 2026), so a
// database or backup reader holds nothing that signs anyone in. The person keeps the plain token; the row keeps
// `h1:` + base64url(sha256(token)).
//
// Rows written before this change hold the plain token. A lookup accepts both forms (lookupKeys) so nobody is signed
// out by the deploy; a session found by its plain form is rewritten to the hash on that first use (services/auth.ts),
// and a plain reset link runs out within the hour. A presented token that contains ':' is never looked up: a plain
// token (generateToken, base64url) never has one, so a stored hash can never be replayed as a token.

export const HASHED_TOKEN_PREFIX = "h1:";

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The stored form of a token. */
export async function storedTokenKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return HASHED_TOKEN_PREFIX + b64url(new Uint8Array(digest));
}

/** False for a value that can never be a plain token (empty, or carrying ':' like a stored hash). */
export function isPresentableToken(token: string | null | undefined): token is string {
  return typeof token === "string" && token.length > 0 && !token.includes(":");
}

/** [stored hash, plain] for `WHERE token IN (?, ?)`; null when the value can never be a token. */
export async function lookupKeys(token: string | null | undefined): Promise<[string, string] | null> {
  if (!isPresentableToken(token)) return null;
  return [await storedTokenKey(token), token];
}
