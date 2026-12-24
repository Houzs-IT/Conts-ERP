import type { StatementMovement } from './bank-reconcile';
import { fmtSen } from '../scm/shared/format';

export type MonthStatement = {
  id: number;
  fileName: string;
  periodFrom: string | null;
  periodTo: string | null;
  openingBalanceSen: number | null;
  closingBalanceSen: number | null;
};

export type TypedBalance = {
  month: string;
  closingSen: number;
  typedBy: string | null;
  typedAt: string;
  note: string | null;
};

export type PrintedBalance = {
  month: string;
  closingSen: number;
  statementId: number;
  fileName: string;
  on: string;
};

export type MonthBalances = {
  closing: TypedBalance | null;
  previousClosing: TypedBalance | null;
  previousPrinted?: PrintedBalance | null;
};

export const NO_TYPED_BALANCES: MonthBalances = { closing: null, previousClosing: null };

export type ChainBreak = {
  beforeId: number;
  beforeFile: string;
  beforeTo: string;
  beforeClosingSen: number;
  afterId: number;
  afterFile: string;
  afterFrom: string;
  afterOpeningSen: number;
  gapSen: number;
};

export type BalanceSource = {
  statementId: number | null;
  fileName: string | null;
  on: string;
  typed?: { month: string; by: string | null; at: string; note: string | null };
  carried?: { month: string };
};

export type MonthAssembly = {
  month: string;
  monthFrom: string;
  monthTo: string;
  periodFrom: string;
  periodTo: string;

  statementOpeningSen: number | null;
  openingFrom: BalanceSource | null;
  statementClosingSen: number | null;
  closingFrom: BalanceSource | null;

  spanningIds: number[];
  breaks: ChainBreak[];
  gaps: string[];
  complete: boolean;
};

const pad = (n: number) => String(n).padStart(2, '0');

export function printedClosingOf(statements: MonthStatement[], month: string): PrintedBalance | null {
  const printing = statements
    .filter((s) => s.periodFrom != null && s.periodTo != null && s.closingBalanceSen != null
      && monthOf(s.periodFrom) === month && monthOf(s.periodTo) === month)
    .sort((a, b) => String(a.periodFrom).localeCompare(String(b.periodFrom)) || String(a.periodTo).localeCompare(String(b.periodTo)));
  const last = printing[printing.length - 1];
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- periodTo is read off the database row and may be null on an old statement
  return last == null ? null : { month, closingSen: Number(last.closingBalanceSen), statementId: last.id, fileName: last.fileName, on: String(last.periodTo) };
}

export function monthWindow(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const year = Number(m[1]);
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return null;
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return { from: `${m[1]}-${m[2]}-01`, to: `${m[1]}-${m[2]}-${pad(last)}` };
}

export const monthOf = (iso: string): string => iso.slice(0, 7);

export function previousMonth(month: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return null;
  return mon === 1 ? `${Number(m[1]) - 1}-12` : `${m[1]}-${pad(mon - 1)}`;
}

export function nextMonth(month: string): string | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const mon = Number(m[2]);
  if (mon < 1 || mon > 12) return null;
  return mon === 12 ? `${Number(m[1]) + 1}-01` : `${m[1]}-${pad(mon + 1)}`;
}

const rm = (sen: number) =>
  `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function assembleMonth(
  month: string,
  statements: MonthStatement[],
  movements: StatementMovement[],
  typed: MonthBalances = NO_TYPED_BALANCES,
): MonthAssembly | null {
  const window = monthWindow(month);
  if (!window) return null;

  const inside = statements.filter(
    (s) => s.periodFrom != null && s.periodTo != null
      && monthOf(s.periodFrom) === month && monthOf(s.periodTo) === month,
  );
  const spanningIds = statements
    .filter((s) => !inside.some((i) => i.id === s.id))
    .map((s) => s.id);

  const ordered = [...inside].sort(
    (a, b) => String(a.periodFrom).localeCompare(String(b.periodFrom))
      || String(a.periodTo).localeCompare(String(b.periodTo)),
  );

  const first = ordered.find((s) => s.openingBalanceSen != null) ?? null;
  const withClosing = ordered.filter((s) => s.closingBalanceSen != null);
  const last = withClosing.length > 0 ? withClosing[withClosing.length - 1]! : null;

  /* Rule 4: a figure a file PRINTS always wins. Where no file inside the month
     prints one, a figure somebody TYPED off the bank's own month-end statement
     stands in — this month's typed closing at the end, and the previous
     month's typed closing at the start, because a month opens where the last
     one closed. Only the figure for exactly that month is taken: a caller
     handing over some other month's figure is ignored, not believed. */
  const prev = previousMonth(month);
  const typedOpening = typed.previousClosing != null && prev != null && typed.previousClosing.month === prev
    ? typed.previousClosing : null;
  const typedClosing = typed.closing != null && typed.closing.month === month ? typed.closing : null;
  const printedOpening = typed.previousPrinted != null && prev != null && typed.previousPrinted.month === prev
    ? typed.previousPrinted : null;
  const statementOpeningSen = first?.openingBalanceSen ?? printedOpening?.closingSen ?? typedOpening?.closingSen ?? null;
  const statementClosingSen = last?.closingBalanceSen ?? typedClosing?.closingSen ?? null;
  const typedSource = (t: TypedBalance, on: string): BalanceSource => ({
    statementId: null, fileName: null, on,
    typed: { month: t.month, by: t.typedBy, at: t.typedAt, note: t.note },
  });
  const openingFrom: BalanceSource | null = first != null
    ? { statementId: first.id, fileName: first.fileName, on: String(first.periodFrom) }
    : printedOpening != null
      ? { statementId: printedOpening.statementId, fileName: printedOpening.fileName, on: printedOpening.on, carried: { month: printedOpening.month } }
    : typedOpening != null && prev != null
      ? typedSource(typedOpening, monthWindow(prev)?.to ?? window.from)
      : null;
  const closingFrom: BalanceSource | null = last != null
    ? { statementId: last.id, fileName: last.fileName, on: String(last.periodTo) }
    : typedClosing != null
      ? typedSource(typedClosing, window.to)
      : null;

  const breaks: ChainBreak[] = [];
  for (let i = 1; i < ordered.length; i += 1) {
    const before = ordered[i - 1]!;
    const after = ordered[i]!;
    if (before.closingBalanceSen == null || after.openingBalanceSen == null) continue;
    if (String(after.periodFrom) <= String(before.periodTo)) continue;
    const gapSen = after.openingBalanceSen - before.closingBalanceSen;
    if (gapSen === 0) continue;
    breaks.push({
      beforeId: before.id,
      beforeFile: before.fileName,
      beforeTo: String(before.periodTo),
      beforeClosingSen: before.closingBalanceSen,
      afterId: after.id,
      afterFile: after.fileName,
      afterFrom: String(after.periodFrom),
      afterOpeningSen: after.openingBalanceSen,
      gapSen,
    });
  }

  const covered = [
    ...ordered.map((s) => String(s.periodFrom)),
    ...ordered.map((s) => String(s.periodTo)),
    ...movements.map((m) => m.bookedOn),
  ].filter((d) => d >= window.from && d <= window.to).sort();
  const periodFrom = covered[0] ?? window.from;
  const periodTo = covered[covered.length - 1] ?? window.to;

  const gaps: string[] = [];
  const noneInside = inside.length === 0;
  if (statementOpeningSen == null) {
    gaps.push(noneInside
      ? `No file uploaded for ${month} lies wholly inside it, so the month has no opening balance of its own.`
      : `None of this month's files prints an opening balance.`
        + (prev == null ? '' : ` Type the closing balance of ${prev} off the bank's month-end statement and ${month} opens there.`));
  }
  if (statementClosingSen == null) {
    gaps.push(noneInside
      ? `No file uploaded for ${month} lies wholly inside it, so the month has no closing balance of its own.`
      : `None of this month's files prints a closing balance. Type it off the bank's month-end statement and the month can tally.`);
  }
  for (const b of breaks) {
    gaps.push(
      `${b.beforeFile} closes on ${b.beforeTo} and ${b.afterFile} opens on ${b.afterFrom} at a different figure`
      + ` — ${fmtSen(Math.abs(b.gapSen))} moved on days between them that have not been uploaded.`,
    );
  }
  if (spanningIds.length > 0) {
    gaps.push(
      `${spanningIds.length} file(s) cross the edge of this month. Their movements inside ${month} are counted;`
      + ' their opening and closing balances belong to the month they start and end in.',
    );
  }

  let typedShortSen = 0;
  if ((openingFrom?.typed != null || openingFrom?.carried != null || closingFrom?.typed != null)
    && statementOpeningSen != null && statementClosingSen != null) {
    const moved = movements.filter((m) => m.state !== 'IGNORED').reduce((s, m) => s + m.amountSen, 0);
    typedShortSen = statementClosingSen - (statementOpeningSen + moved);
    if (typedShortSen !== 0) {
      gaps.push(
        `${month} opens at ${rm(statementOpeningSen)}${openingFrom?.typed ? ' (typed)' : openingFrom?.carried ? ` (${openingFrom.carried.month}'s closing)` : ''} and closes at`
        + ` ${rm(statementClosingSen)}${closingFrom?.typed ? ' (typed)' : ''}, but the movements uploaded come to`
        + ` ${rm(moved)} — ${rm(Math.abs(typedShortSen))} is unaccounted for: a day is missing from the files,`
        + ' or a typed figure is wrong.',
      );
    }
  }

  return {
    month,
    monthFrom: window.from,
    monthTo: window.to,
    periodFrom,
    periodTo,
    statementOpeningSen,
    openingFrom,
    statementClosingSen,
    closingFrom,
    spanningIds,
    breaks,
    gaps,
    complete: statementOpeningSen != null && statementClosingSen != null && breaks.length === 0 && typedShortSen === 0,
  };
}
