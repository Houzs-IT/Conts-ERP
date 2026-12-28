import { acNeedsAttention } from './autocount-outbox-status';

export interface AcArchiveRow {
  status: string;
  last_error: string | null;
  archived_at: string | null;
}

export const AC_ARCHIVE_OUTCOMES = [
  'ok',
  'doc-not-found',
  'needs-attention',
  'still-working',
  'already-archived',
  'read-failed',
  'write-failed',
] as const;
export type AcArchiveOutcome = (typeof AC_ARCHIVE_OUTCOMES)[number];

export const AC_ARCHIVE_MEANING: Record<AcArchiveOutcome, string> = {
  ok: 'Cleared from the list. Everything it did is kept and can be brought back.',
  'doc-not-found':
    'There is nothing on the list for this document, so there is nothing to clear.',
  'needs-attention':
    'This document is in the ERP and not in the account book, so it still needs somebody. '
    + 'Put it right, or send it again, and it can be cleared once it has gone through.',
  'still-working':
    'This document is still on its way to AutoCount. Wait for the next send and clear it '
    + 'once it has arrived.',
  'already-archived': 'This document was already cleared from the list.',
  'read-failed': 'The list could not be read, so nothing was changed.',
  'write-failed': 'Nothing was changed — the list refused the change.',
};

export const acArchiveAccepted = (code: AcArchiveOutcome): boolean => code === 'ok';

export interface AcArchiveVerdict {
  code: AcArchiveOutcome;
  rows: number;
  blocked: number;
}

export function acArchiveVerdict(rows: readonly AcArchiveRow[]): AcArchiveVerdict {
  if (rows.length === 0) return { code: 'doc-not-found', rows: 0, blocked: 0 };

  const waiting = rows.filter((r) => r.status === 'pending');
  if (waiting.length > 0) return { code: 'still-working', rows: 0, blocked: waiting.length };

  const open = rows.filter((r) => acNeedsAttention(r.status, r.last_error));
  if (open.length > 0) return { code: 'needs-attention', rows: 0, blocked: open.length };

  const live = rows.filter((r) => r.archived_at === null);
  if (live.length === 0) return { code: 'already-archived', rows: 0, blocked: 0 };

  return { code: 'ok', rows: live.length, blocked: 0 };
}
