import type { ReactNode } from 'react';
import type { SaveProblem } from './authed-fetch';
import { SaveProblemsList } from '../components/SaveProblemsList';

export const AC_NOT_SENT_KEY = 'acNotSent';

export function acNotSentProblemsOf(res: unknown): SaveProblem[] {
  const raw = (res as Record<string, unknown> | null | undefined)?.[AC_NOT_SENT_KEY];
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (p): p is SaveProblem => !!p && typeof (p as SaveProblem).message === 'string',
  );
}

export function acNotSentTitle(docLabel: string): string {
  return `${docLabel} saved — but the accounts have not got it yet`;
}

export const AC_SENT_INCOMPLETE_CODE = 'ac_sent_incomplete';

export function acSentIncompleteTitle(docLabel: string): string {
  return `${docLabel} saved and sent — but not every field on it reached the accounts`;
}

/**
 * Which of the two frames these problems belong in.
 *
 * ALL-OR-NOTHING, and it has to be: a response that somehow carried both
 * verdicts is a response about two different facts, and the safer of the two
 * headlines is "the accounts have not got it" — an operator who checks a
 * document that is actually there loses a minute, one who does not check a
 * document that is missing loses it from the books.
 */
export function acTitleFor(problems: SaveProblem[], docLabel: string): string {
  const allIncomplete = problems.length > 0
    && problems.every((p) => (p as { code?: string }).code === AC_SENT_INCOMPLETE_CODE);
  return allIncomplete ? acSentIncompleteTitle(docLabel) : acNotSentTitle(docLabel);
}

export const AC_NOT_SENT_TONE = 'info' as const;

export async function notifyAcNotSent(
  notify: (opts: { title: string; body?: ReactNode; tone?: 'info' | 'error' }) => Promise<void>,
  res: unknown,
  docLabel: string,
): Promise<void> {
  const problems = acNotSentProblemsOf(res);
  if (problems.length === 0) return;
  await notify({
    title: acTitleFor(problems, docLabel),
    body: <SaveProblemsList problems={problems} />,
    tone: AC_NOT_SENT_TONE,
  });
}
