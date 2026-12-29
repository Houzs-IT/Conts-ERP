/** Booking links made in the store review copy (reviewMeetings.ts). A guest opens one without signing in, so the link
 *  code and the booking token carry a signature of the review side's own key: the server can tell them from any other
 *  and answers them from the copy (review.ts). */
import { hmac } from './auth';

const hex = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
const sign = async (secret: string, what: string, length: number) =>
  [...atob((await hmac(secret, `store-review-guest:${what}`)).replace(/-/g, '+').replace(/_/g, '/'))].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join('').slice(0, length);

/** `secret` is the review side's session key. */
export async function newGuestCode(secret: string): Promise<string> {
  const nonce = hex(4);
  return `demo-${nonce}${await sign(secret, `link:${nonce}`, 16)}`;
}

export async function newGuestToken(secret: string): Promise<string> {
  const nonce = hex(16);
  return nonce + await sign(secret, `booking:${nonce}`, 32);
}

const CODE = /^\/api\/public\/meetings\/links\/demo-([a-f0-9]{8})([a-f0-9]{16})(\/|$)/;
const TOKEN = /^\/api\/public\/meetings\/bookings\/([a-f0-9]{32})([a-f0-9]{32})(\/|$)/;

export async function isReviewGuestPath(secret: string, path: string): Promise<boolean> {
  const code = CODE.exec(path);
  if (code) return await sign(secret, `link:${code[1]}`, 16) === code[2];
  const token = TOKEN.exec(path);
  return !!token && await sign(secret, `booking:${token[1]}`, 32) === token[2];
}
