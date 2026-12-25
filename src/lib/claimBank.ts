/**
 * The bank a Direct Claim to Me is paid to (chew, 12 Nov 2026): prefilled from the person's saved details and changed
 * on the claim only. A claim never writes the saved records (chew: leave the saved bank records alone). The rules are
 * the engine's (engine/backend/src/conts/my-claims-routes.ts claimBank); the forms and the job's documents route check
 * them first, so the person hears which field is wrong before anything is sent.
 */
export interface ClaimBank { bankName: string; accountNo: string; accountName: string }

/** The first field that is wrong, in the order of the form, or null when the bank can be sent. The account number is
 *  digits only, 5 to 30 of them, once spaces and dashes are dropped. */
export function bankProblem(b: Partial<ClaimBank> | null | undefined): keyof ClaimBank | null {
  const bankName = String(b?.bankName ?? '').trim();
  const accountNo = String(b?.accountNo ?? '').replace(/[\s-]/g, '');
  const accountName = String(b?.accountName ?? '').trim();
  if (!bankName || bankName.length > 60) return 'bankName';
  if (!/^\d{5,30}$/.test(accountNo)) return 'accountNo';
  if (!accountName || accountName.length > 100) return 'accountName';
  return null;
}

/** Who pays a claim back until the person chooses: finance once it names a PO (chew, 16 Dec 2026: seven claims for POs
 *  went to petty cash, where the form started; goods on a PO are not bought with petty cash, FINANCE-SOP 6), else the
 *  department's petty cash. */
export const paidBackBy = (picked: 'float' | 'finance' | null, namesPo: boolean): 'float' | 'finance' => picked ?? (namesPo ? 'finance' : 'float');

/** A colleague a claim can be paid to by name: their account is saved, and the engine reads it when the claim is handed
 *  in, so the number never reaches the form (GET /claims/payees). `accountName` is the name on it when it is another. */
export interface Payee { userId: string; name: string; accountName: string | null }
export const NOT_LISTED = 'not-listed';

/** Who a transfer goes to, as the claim sends it (engine handInHandler), or what is still missing. `payees` empty: there
 *  is nobody to choose by name, so the account is typed. */
export function paidTo(x: { someoneElse: boolean; payees: readonly Payee[]; payeeId: string; bank: ClaimBank }):
  { ok: true; send: { payeeUserId: string } | { bank: ClaimBank }; name: string } | { ok: false; wrong: keyof ClaimBank | 'payee' } {
  if (x.someoneElse && x.payees.length > 0 && x.payeeId !== NOT_LISTED) {
    const payee = x.payees.find(p => p.userId === x.payeeId);
    return payee ? { ok: true, send: { payeeUserId: payee.userId }, name: payee.name } : { ok: false, wrong: 'payee' };
  }
  const wrong = bankProblem(x.bank);
  return wrong ? { ok: false, wrong } : { ok: true, send: { bank: x.bank }, name: x.someoneElse ? x.bank.accountName.trim() : 'you' };
}
