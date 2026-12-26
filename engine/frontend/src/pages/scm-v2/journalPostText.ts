import { fmtSen, fmtDateOrDash } from '../../vendor/shared/format';
import type { JournalEntry, JournalEntryLine } from '../../vendor/scm/lib/accounting-queries';

const SHOWN = 6;

/** What Post asks before it writes a manual journal to the books (walk W6-14: one click posted with no question). It
 *  names the entry, the date, the total and each line, so the person sees what goes in. Shared by the card and its test. */
export function journalPostQuestion(je: Pick<JournalEntry, 'je_no' | 'entry_date' | 'total_debit_sen'>, lines: readonly Pick<JournalEntryLine, 'account_code' | 'debit_sen' | 'credit_sen'>[], nameOf: ReadonlyMap<string, string>): { title: string; lines: string[]; after: string } {
  const shown = lines.slice(0, SHOWN).map((l) => {
    const side = l.debit_sen > 0 ? `Dr ${fmtSen(l.debit_sen)}` : `Cr ${fmtSen(l.credit_sen)}`;
    const name = nameOf.get(l.account_code);
    return `${side} · ${l.account_code}${name ? ` ${name}` : ''}`;
  });
  if (lines.length > SHOWN) shown.push(`and ${lines.length - SHOWN} more line${lines.length - SHOWN === 1 ? '' : 's'}`);
  return {
    title: `Post ${je.je_no} to the books?`,
    lines: shown,
    after: `Total ${fmtSen(je.total_debit_sen)}, dated ${fmtDateOrDash(je.entry_date)}. Once posted it is in the ledger; to take it back, Reverse it.`,
  };
}

/** The line under a manual journal's totals. Nothing typed yet is not "not balanced" (walk W6-14). */
export function journalBalanceWord(totals: { dr: number; cr: number; bad: boolean }): { word: string; tone: 'good' | 'bad' | 'quiet' } {
  if (totals.bad) return { word: 'invalid amounts', tone: 'bad' };
  if (totals.dr === 0 && totals.cr === 0) return { word: 'enter amounts', tone: 'quiet' };
  return totals.dr === totals.cr ? { word: 'balanced', tone: 'good' } : { word: 'not balanced', tone: 'bad' };
}
