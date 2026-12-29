/** Values the audit trail never keeps (owner, 13 Dec 2026): passwords, PINs, tokens, secrets, bank / card numbers, and
 *  IC / passport numbers (PDPA). Masked when the row is WRITTEN (audit(), auditMany(), and the database's row trigger,
 *  pos.audit_secret_key in migrations 0473 and 0575, which uses this same rule), and again when the trail is read. The key is
 *  compared without case, underscores or dashes, so bank_account_number and bankAccountNumber are the same field.
 *  A last-4 (bank_account_last4) and an id (bank_account_id) stay readable. */
export const MASK = '***';

const SECRET = /(password|passcode|passwd|secret|token|apikey|privatekey|backupcode|cvv|iban|hash$|pin$|pincode|^bankaccount$|bankaccountnumber|^accountnumber$|cardnumber|^cardno$|icnumber|^icno$|nric|passportnumber|passportno)/;
/** A person's ID number and birth date. "set" and "empty" say only that there is one, so they stay readable. */
const ID_DETAIL = /(^idnumber$|^idno$|dateofbirth)/;
const squash = (key: string) => key.toLowerCase().replace(/[^a-z0-9]/g, '');

export function isSecretKey(key: string): boolean {
  return SECRET.test(squash(key)) || ID_DETAIL.test(squash(key));
}

/** A copy of `v` with every secret-shaped field's value replaced by "***" (null stays null), at any depth. */
export function maskSecrets<T>(v: T, depth = 0): T {
  if (depth > 20 || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(x => maskSecrets(x, depth + 1)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const marker = (x === 'set' || x === 'empty') && ID_DETAIL.test(squash(k));
    out[k] = isSecretKey(k) && x !== null && x !== undefined && !marker ? MASK : maskSecrets(x, depth + 1);
  }
  return out as T;
}
