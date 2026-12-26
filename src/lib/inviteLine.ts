/** The line under an invited person's status on Users (walk W8-18, 26 Dec 2026). "Sent <date>" only when the newest
 *  invitation email really went out (GET /api/users inviteSentAt, set by a send that succeeded); otherwise "Email not
 *  sent", as Hookka's invite list words it, so nobody waits for an email that never left. */
export function inviteLine(sentAt: string | null | undefined, date: (iso: string) => string): { text: string; warn: boolean } {
  return sentAt ? { text: `Sent ${date(sentAt)}`, warn: false } : { text: 'Email not sent', warn: true };
}

/** What to do when the invitation email did not go out: the person still needs a way in. */
export const NO_MAIL_INVITE = 'Use Reset password on the row to hand them a password yourself.';
