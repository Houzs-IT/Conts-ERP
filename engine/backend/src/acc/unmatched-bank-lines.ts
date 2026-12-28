import { ENTRY_MATCH_WINDOW_DAYS } from './bank-match';
import { dayGap } from './unmatched-payments';

export type BankLineWhat = 'CARD' | 'IN' | 'OUT';

export type DecidedBankLine = {
  id: number;
  statementId: number;
  accountCode: string;
  bookedOn: string;
  description: string;
  reference: string | null;
  amountSen: number;
  kind: string;
  acquirerCode: string | null;
  note: string | null;
};

export type EntryOffer = { jeNo: string; entryDate: string; doc: string | null; who: string | null; daysApart: number };

export type UnmatchedBankLine = {
  lineId: number;
  statementId: number;
  accountCode: string;
  bankName: string | null;
  bookedOn: string;
  month: string;
  description: string;
  reference: string | null;
  amountSen: number;
  what: BankLineWhat;
  kind: string;
  acquirerCode: string | null;
  note: string | null;
  entryCount: number;
  entries: EntryOffer[];
  ageDays: number;
};

export const MAX_ENTRY_OFFERS = 3;

export const whatOf = (kind: string, amountSen: number): BankLineWhat =>
  (amountSen < 0 ? 'OUT' : kind.startsWith('PAYOUT') ? 'CARD' : 'IN');

const shownDay = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function entryWords(offers: readonly EntryOffer[], what: 'IN' | 'OUT'): string {
  const first = offers.at(0);
  if (first === undefined) {
    return `No entry of this amount in the books within ${ENTRY_MATCH_WINDOW_DAYS} days of it — ${what === 'IN' ? 'record the receipt' : 'record the payment'} first.`;
  }
  if (offers.length === 1) {
    const who = [first.doc, first.who].filter(Boolean).join(' · ') || first.jeNo;
    return `One entry of this amount: ${who}, ${shownDay(first.entryDate)} — match it on Bank reconciliation.`;
  }
  return `${offers.length} entries of this amount within ${ENTRY_MATCH_WINDOW_DAYS} days — pick the right one on Bank reconciliation.`;
}

export function unmatchedBankLinesOf(
  lines: readonly DecidedBankLine[],
  offersOf: (line: DecidedBankLine) => readonly EntryOffer[],
  bankNameOf: (accountCode: string) => string | null,
  today: string,
): UnmatchedBankLine[] {
  return lines
    .filter((l) => l.amountSen !== 0)
    .map((l): UnmatchedBankLine => {
      const what = whatOf(l.kind, l.amountSen);
      const offers = what === 'CARD' ? [] : offersOf(l);
      return {
        lineId: l.id,
        statementId: l.statementId,
        accountCode: l.accountCode,
        bankName: bankNameOf(l.accountCode),
        bookedOn: l.bookedOn,
        month: l.bookedOn.slice(0, 7),
        description: l.description,
        reference: l.reference,
        amountSen: l.amountSen,
        what,
        kind: l.kind,
        acquirerCode: l.acquirerCode,
        note: what === 'CARD' ? l.note : entryWords(offers, what),
        entryCount: offers.length,
        entries: offers.slice(0, MAX_ENTRY_OFFERS),
        ageDays: dayGap(l.bookedOn, today),
      };
    })
    .sort((a, b) => b.ageDays - a.ageDays || a.accountCode.localeCompare(b.accountCode) || a.lineId - b.lineId);
}
