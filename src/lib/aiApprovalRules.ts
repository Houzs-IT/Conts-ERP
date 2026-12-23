/**
 * The two rules the AI Connector's approval page (src/pages/AiApprovals.tsx) applies to a waiting action. They live
 * here so they are tested as themselves (src/lib/mcpRecheck.test.mjs), not read off the page as text.
 */

/** What a waiting action tells the page about itself. */
export interface WaitingAction {
  status: string;
  unsafe?: boolean;
  /** Set by the server when the action takes a row away, judged by the route, not by the word DELETE. */
  removes?: boolean;
  removal?: { takes: string; permanent: boolean; afterwards: string } | null;
  needsSecret?: { kind: string; label: string; min: number; optional?: true } | null;
}

/** What the person must type before Approve can run, or null when it fits. The server checks it again
 *  (functions/_lib/mcpTypedSecret.ts typedSecretRefusal); these are the same rules, so the button never lies. */
export function secretNotReady(need: WaitingAction['needsSecret'], typed: string): string | null {
  if (!need) return null;
  const noun = need.kind === 'pin' ? 'PIN' : need.kind === 'code' ? 'code' : 'password';
  // Where the route keeps what it has when nothing is sent, an empty box is an answer: leave it as it is.
  if (!typed) return need.optional ? null : `Type the ${noun} to approve this.`;
  if (/[\r\n\t]/.test(typed)) return `The ${noun} must be on one line.`;
  if (typed.length < need.min) return `The ${noun} must be at least ${need.min} characters.`;
  if (typed.length > 200) return `The ${noun} is too long.`;
  return null;
}

/** Whether a row could ever go through an "approve everything" button. Anything that takes a row away, and anything
 *  needing a password, PIN or code, never can: each is read, shown and approved on its own (owner, 22 Dec 2026). This
 *  page approves one row at a time and has no such button; the rule is here so it stays true if one is ever added.
 *  `removes` comes from the server, which judges it by the route (recheck, 23 Dec 2026: an archive or a cancel takes a
 *  row away as surely as a DELETE does, and the method alone does not say so). */
export const bulkApprovable = (a: WaitingAction): boolean =>
  a.status === 'waiting' && !a.unsafe && !a.removes && !a.removal && !a.needsSecret;
