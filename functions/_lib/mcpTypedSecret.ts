/**
 * A password, PIN or door code typed by the person on the approval card (owner, 22 Dec 2026: accounts and access are
 * open). The AI never handles one:
 *
 *   at the proposal   the route's secret key, and anything else that looks like a password, PIN, token or code, is
 *                     refused in the proposal body (secretBodyRefusal). The proposal stores no such value, so the
 *                     pending row, the audit trail and the AI app's copy of the summary never hold one.
 *   on the card       the field is shown with the route's own label, and Approve stays disabled until what is typed
 *                     fits (typedSecretRefusal: long enough, one line, no hidden characters).
 *   at Approve        the typed value fills the route's key for that ONE write (withTypedSecret) and is dropped
 *                     straight afterwards. It is never written to the pending row, the audit row or the reply.
 *
 * Pure: unit-tested in src/lib/mcpOpenActions.test.mjs.
 */
import type { SecretRule } from './mcpOpenActions';

type Obj = Record<string, unknown>;

/** A body key whose value could open an account or a door: never sent by an AI app, at any depth. */
export const SECRET_BODY_KEY = /(^|[^a-z])(password|passcode|passphrase|pin|pincode|secret|token|otp|totp|code|credential|apikey|api_key|private_key)([^a-z]|$)/i;
/** Keys that only look like one: an invoice code, a country code, a status code (checked before SECRET_BODY_KEY); an
 *  account's, driver's, fabric's or product model's own number, without which those records could not be added at all
 *  (drill, 26 Dec 2026). */
const NOT_A_SECRET = /^(code|contractCode|countryCode|currencyCode|invoiceCode|postCode|postcode|stateCode|unitCode|accountCode|driverCode|fabricCode|modelCode|zipCode|statusCode|errorCode|bankCode|refCode|promoCode)$/;

/** Whether one key names something secret (the camelCase and snake_case words of it). */
export function isSecretKey(key: string): boolean {
  if (NOT_A_SECRET.test(key)) return false;
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_.]+/g, ' ');
  // Also the run-together spelling, so api_key, apiKey and private_key are all caught.
  const flat = key.replace(/[-_. ]+/g, '').toLowerCase();
  return SECRET_BODY_KEY.test(` ${words} `)
    || /(password|passcode|passphrase|pincode|apikey|privatekey|publickey|accesstoken|refreshtoken|sessiontoken|credential)/.test(flat);
}

/**
 * Null when a proposal body carries no password, PIN or code; else why it is refused. `secretKey` is the route's own
 * key, named so the refusal can say where it will be typed instead. Walks nested objects and lists.
 */
export function secretBodyRefusal(body: unknown, rule?: SecretRule, depth = 0): string | null {
  if (depth > 8 || !body || typeof body !== 'object') return null;
  if (Array.isArray(body)) {
    for (const x of body) { const r = secretBodyRefusal(x, rule, depth + 1); if (r) return r; }
    return null;
  }
  for (const [k, v] of Object.entries(body as Obj)) {
    // The route's own key is always refused, whatever it is called (a bank account number, for instance).
    if (isSecretKey(k) || (rule && k === rule.key)) {
      return rule && k === rule.key
        ? `Not proposed: "${k}" is never sent by an AI app. Propose the rest, and type the ${rule.kind === 'pin' ? 'PIN' : rule.kind === 'code' ? 'code' : 'password'} yourself on the approval card in the ERP.`
        : `Not proposed: "${k}" is a password, PIN, code or token. An AI app never sends one. Do it in the ERP.`;
    }
    const r = secretBodyRefusal(v, rule, depth + 1); if (r) return r;
  }
  return null;
}

/** What the field is called in a refusal and on the card. */
export const secretNoun = (kind: SecretRule['kind']) => (kind === 'pin' ? 'PIN' : kind === 'code' ? 'code' : 'password');

/**
 * Null when the value the person typed on the approval card fits; else why Approve cannot run yet. The same rule the
 * card's Approve button applies, so the two can never disagree.
 */
export function typedSecretRefusal(rule: SecretRule | undefined, typed: unknown): string | null {
  const noun = rule ? secretNoun(rule.kind) : 'password';
  if (!rule) return typeof typed === 'string' && typed !== '' ? 'This action does not take a password, PIN or code.' : null;
  // Where the route keeps what it has when the field is not sent, an empty box means "leave it as it is" (second
  // recheck, 23 Dec 2026: relabelling an owner's bank account or a door code used to overwrite the real value).
  if (typeof typed !== 'string' || typed === '') return rule.optional ? null : `Type the ${noun} to approve this.`;
  if (/[\r\n\t]/.test(typed)) return `The ${noun} must be on one line.`;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\uFEFF]/.test(typed)) return `The ${noun} contains a hidden or control character.`;
  if (typed.length < rule.min) return `The ${noun} must be at least ${rule.min} characters.`;
  if (typed.length > 200) return `The ${noun} is too long.`;
  return null;
}

/** The body for the ONE write, with the typed value under the route's own key. The value goes nowhere else. */
export function withTypedSecret(body: unknown, rule: SecretRule | undefined, typed: string): unknown {
  if (!rule) return body;
  // Nothing typed on a route that keeps what it has: its key is not sent at all, so the stored value stays.
  if (rule.optional && (typeof typed !== 'string' || typed === '')) return body;
  const base = body && typeof body === 'object' && !Array.isArray(body) ? (body as Obj) : {};
  return { ...base, [rule.key]: typed };
}
