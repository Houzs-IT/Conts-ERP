import { fmtSen } from '../scm/shared/format';

export type LedgerMovement = {
  jeNo: string;
  entryDate: string;
  sourceType: string | null;
  sourceDocNo: string | null;
  debitSen: number;
  creditSen: number;
  notes?: string | null;
  partyName?: string | null;
};

export type StatementMovement = {
  id: number;
  bookedOn: string;
  description: string;
  reference: string | null;
  amountSen: number;
  state: 'OPEN' | 'POSTED' | 'IGNORED';
  jeNo?: string | null;
  jeNos?: string[];
};

export type ReconcileInput = {
  periodFrom: string;
  periodTo: string;
  statementOpeningSen: number | null;
  statementClosingSen: number | null;
  movements: StatementMovement[];
  ledger: LedgerMovement[];
  claimedElsewhere?: ReadonlySet<string>;
};

export type UnexplainedSide = {
  count: number;
  sen: number;
};

export type Reconciliation = {
  periodFrom: string;
  periodTo: string;

  openingStatementSen: number | null;
  openingLedgerSen: number;
  broughtForwardSen: number | null;

  movementsStatementSen: number;
  movementsLedgerSen: number;

  closingStatementSen: number | null;
  closingLedgerSen: number;
  differenceSen: number | null;

  bankNotInBooks: UnexplainedSide;
  booksNotOnBank: UnexplainedSide;
  unmatchedJeNos: string[];

  carried: UnexplainedSide;
  carriedJeNos: string[];
  clearedFromBeforeSen: number;
  broughtForwardExplained: boolean | null;

  outstandingPayments: UnexplainedSide;
  outstandingReceipts: UnexplainedSide;
  outstandingJeNos: string[];
  computedClosingSen: number;
  unexplainedSen: number | null;
  tallies: boolean;

  consistent: boolean;
  inconsistency: string | null;

  reconciled: boolean;
};

const sum = <T>(xs: T[], pick: (x: T) => number) => xs.reduce((s, x) => s + pick(x), 0);

const net = (m: LedgerMovement) => m.debitSen - m.creditSen;

export function reconcileBankStatement(input: ReconcileInput): Reconciliation {
  const { periodFrom, periodTo, movements, ledger } = input;

  const before = ledger.filter((l) => l.entryDate < periodFrom);
  const during = ledger.filter((l) => l.entryDate >= periodFrom && l.entryDate <= periodTo);

  const openingLedgerSen = sum(before, net);
  const movementsLedgerSen = sum(during, net);
  const closingLedgerSen = openingLedgerSen + movementsLedgerSen;

  /* An IGNORED movement is one a person has declared none of our business —
     a transfer between our own accounts already booked from the other side,
     say. It is not part of the difference, and it is not part of what the
     statement claims to have moved either, or the identity would not close. */
  const live = movements.filter((m) => m.state !== 'IGNORED');
  const movementsStatementSen = sum(live, (m) => m.amountSen);

  const openingStatementSen = input.statementOpeningSen;
  const closingStatementSen = input.statementClosingSen
    ?? (openingStatementSen == null ? null : openingStatementSen + movementsStatementSen);

  const broughtForwardSen = openingStatementSen == null ? null : openingStatementSen - openingLedgerSen;
  const differenceSen = closingStatementSen == null ? null : closingStatementSen - closingLedgerSen;

  const open = movements.filter((m) => m.state === 'OPEN');
  const bankNotInBooks: UnexplainedSide = { count: open.length, sen: sum(open, (m) => m.amountSen) };

  const claimed = new Set<string>();
  for (const m of movements) {
    if (m.jeNo) claimed.add(m.jeNo);
    for (const n of m.jeNos ?? []) claimed.add(n);
  }
  const unmatched = during.filter((l) => !claimed.has(l.jeNo));
  const booksNotOnBank: UnexplainedSide = { count: unmatched.length, sen: sum(unmatched, net) };

  const elsewhere = input.claimedElsewhere ?? new Set<string>();
  const carriedEntries = before.filter((l) => !claimed.has(l.jeNo) && !elsewhere.has(l.jeNo));
  const carried: UnexplainedSide = { count: carriedEntries.length, sen: sum(carriedEntries, net) };
  const clearedFromBeforeSen = sum(before.filter((l) => claimed.has(l.jeNo)), net);
  const broughtForwardExplained = broughtForwardSen == null
    ? null
    : broughtForwardSen + clearedFromBeforeSen + carried.sen === 0;

  /* THE CHECK. Four numbers arrived at four different ways; if they do not
     satisfy the identity, say so instead of publishing the difference. The
     bank moves by an earlier entry the period it clears; the books moved when
     it was posted — so what cleared from before the period is a term of its
     own, not part of either unmatched side. */
  let consistent = true;
  let inconsistency: string | null = null;
  if (differenceSen != null && broughtForwardSen != null) {
    const expected = bankNotInBooks.sen - booksNotOnBank.sen + broughtForwardSen + clearedFromBeforeSen;
    if (expected !== differenceSen) {
      consistent = false;
      inconsistency =
        `The difference of ${fmtSen(differenceSen)} does not equal what is unmatched on either side `
        + `(${fmtSen(bankNotInBooks.sen)} on the bank, ${fmtSen(booksNotOnBank.sen)} in the books, `
        + `${fmtSen(broughtForwardSen)} brought forward${clearedFromBeforeSen !== 0 ? `, ${fmtSen(clearedFromBeforeSen)} cleared from earlier months` : ''} = ${fmtSen(expected)}). `
        + 'The statement balances and the lines under them disagree — check the file before trusting either.';
    }
  }

  const outstanding = [...unmatched, ...carriedEntries];
  const pays = outstanding.filter((l) => net(l) < 0);
  const rcts = outstanding.filter((l) => net(l) > 0);
  const outstandingPayments: UnexplainedSide = { count: pays.length, sen: sum(pays, net) };
  const outstandingReceipts: UnexplainedSide = { count: rcts.length, sen: sum(rcts, net) };
  const computedClosingSen = closingLedgerSen - (booksNotOnBank.sen + carried.sen) + bankNotInBooks.sen;
  const unexplainedSen = closingStatementSen == null ? null : closingStatementSen - computedClosingSen;
  const tallies = consistent && unexplainedSen === 0;

  return {
    periodFrom, periodTo,
    openingStatementSen, openingLedgerSen, broughtForwardSen,
    movementsStatementSen, movementsLedgerSen,
    closingStatementSen, closingLedgerSen, differenceSen,
    bankNotInBooks, booksNotOnBank,
    unmatchedJeNos: unmatched.map((l) => l.jeNo),
    carried, carriedJeNos: carriedEntries.map((l) => l.jeNo), clearedFromBeforeSen, broughtForwardExplained,
    outstandingPayments, outstandingReceipts, outstandingJeNos: outstanding.map((l) => l.jeNo),
    computedClosingSen, unexplainedSen, tallies,
    consistent, inconsistency,
    reconciled: tallies && bankNotInBooks.count === 0,
  };
}
