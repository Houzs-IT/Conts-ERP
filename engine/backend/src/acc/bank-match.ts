import type { BankLine } from './bank-parse';
import { toIsoDate } from './settlement-parse';

export type BankMovement = {
  lines: BankLine[];
  bookedOn: string;
  description: string;
  reference: string | null;
  amountSen: number;
  chargeSen: number;
};

function joinKey(l: BankLine, rules: BankRecognitionRule[]): string | null {
  if (l.reference) return `ref|${l.reference}|${l.bookedOn}`;
  if (rules.length === 0) return null;
  const seen = recogniseAcquirer(rules, l);
  if (!seen?.merchantNo) return null;
  const words = l.description.toUpperCase().replace(/\s+/g, ' ').trim();
  return `mn|${seen.acquirerCode}|${seen.merchantNo}|${words}|${l.bookedOn}`;
}

export const MAX_CHARGE_SHARE = 0.1;

/**
 * Join a credit with the charge(s) the bank took back against it.
 *
 * Only that shape. See the header: two credits sharing a reference are two
 * payouts, and the real file contains both traps. `rules` lets lines with no
 * reference join on the acquirer and merchant they are recognised as; without
 * rules such lines stand alone. With rules, a credit only takes a charge back
 * when a rule proves it is an acquirer's payout — Hong Leong prints the other
 * party's name as the reference, and an own-account transfer names the company
 * itself both ways, so a transfer in and a transfer out share it — and never a
 * charge above MAX_CHARGE_SHARE of the credit.
 */
export function groupBankMovements(lines: BankLine[], rules: BankRecognitionRule[] = []): BankMovement[] {
  const single = (l: BankLine): BankMovement => ({
    lines: [l], bookedOn: l.bookedOn, description: l.description,
    reference: l.reference, amountSen: l.amountSen, chargeSen: 0,
  });

  const buckets = new Map<string, BankLine[]>();
  for (const l of lines) {
    const key = joinKey(l, rules);
    if (!key) continue;
    const at = buckets.get(key);
    if (at) at.push(l); else buckets.set(key, [l]);
  }

  const joined = new Set<BankLine>();
  const out: BankMovement[] = [];
  for (const group of buckets.values()) {
    const credits = group.filter((l) => l.amountSen > 0);
    const debits = group.filter((l) => l.amountSen < 0);
    /* Exactly one credit, at least one debit. Two credits could not be told
       apart — which charge belongs to which? — so they are left alone and each
       stands as its own movement. */
    if (credits.length !== 1 || debits.length === 0) continue;
    const credit = credits[0]!;
    const chargeSen = debits.reduce((s, d) => s + -d.amountSen, 0);
    /* A "charge" bigger than the credit is not a charge; something else is
       going on and a human should look at it, not this function. Nor is one
       above a tenth of it — no acquirer keeps that much. */
    if (chargeSen >= credit.amountSen) continue;
    if (chargeSen > credit.amountSen * MAX_CHARGE_SHARE) continue;
    /* Only an acquirer's payout has a fee taken back against it. A credit no
       rule recognises is a transfer, a deposit, a refund: the debits beside it
       are payments of their own, whatever words they share. */
    if (rules.length > 0 && !recogniseAcquirer(rules, credit)) continue;
    for (const l of group) joined.add(l);
    out.push({
      lines: [credit, ...debits],
      bookedOn: credit.bookedOn,
      description: credit.description,
      reference: credit.reference,
      amountSen: credit.amountSen - chargeSen,
      chargeSen,
    });
  }

  for (const l of lines) if (!joined.has(l)) out.push(single(l));
  return out.sort((a, b) => (a.lines[0]!.lineNo - b.lines[0]!.lineNo));
}

export type BankRecognitionRule = {
  acquirerCode: string;
  pattern: string;
  field?: 'description' | 'reference' | 'both' | null;
  tradingDatePattern?: string | null;
  merchantPattern?: string | null;
};

export type Recognised = {
  acquirerCode: string;
  tradingDate: string | null;
  merchantNo: string | null;
};

const compile = (src: string, who: string): RegExp => {
  try {
    return new RegExp(src, 'i');
  } catch {
    throw new Error(`The bank recognition rule for ${who} is not a valid pattern: ${src}`);
  }
};

export function recogniseAcquirer(
  rules: BankRecognitionRule[],
  movement: { description: string; reference: string | null },
): Recognised | null {
  for (const rule of rules) {
    const where = rule.field ?? 'both';
    const hay = where === 'description' ? movement.description
      : where === 'reference' ? (movement.reference ?? '')
        : `${movement.description} ${movement.reference ?? ''}`;
    if (!compile(rule.pattern, rule.acquirerCode).test(hay)) continue;

    let tradingDate: string | null = null;
    if (rule.tradingDatePattern) {
      const m = compile(rule.tradingDatePattern, rule.acquirerCode).exec(hay);
      if (m?.[1]) tradingDate = toIsoDate(m[1]);
    }
    let merchantNo: string | null = null;
    if (rule.merchantPattern) {
      const m = compile(rule.merchantPattern, rule.acquirerCode).exec(hay);
      if (m?.[1]) merchantNo = m[1];
    }
    return { acquirerCode: rule.acquirerCode, tradingDate, merchantNo };
  }
  return null;
}

export type PayableBatch = {
  id: number;
  acquirerCode: string;
  fileName?: string;
  periodFrom: string;
  periodTo: string;
  payableSen: number;
  outstandingSen: number;
};

export type PayoutAdviceForMatch = {
  id: number;
  acquirerCode: string;
  fileName: string | null;
  adviceDate: string | null;
  netSen: number;
  days: Array<{ settledOn: string; netSen: number }>;
};

export type BankMatchKind =
  | 'PAYOUT'
  | 'PAYOUT_SPLIT'
  | 'PAYOUT_UNSURE'
  | 'PAYOUT_NO_BATCH'
  | 'OTHER';

export type BankDecision = {
  movement: BankMovement;
  kind: BankMatchKind;
  acquirerCode: string | null;
  tradingDate: string | null;
  merchantNo: string | null;
  batchId: number | null;
  split: Array<{ batchId: number; amountSen: number }>;
  candidates: PayableBatch[];
  clue: string | null;
  /** The acquirer's own payment advice said what this credit pays — the payer's
      answer, not an inference (owner 2026-11-17: a split it spells out matches
      itself; one found by amounts adding up waits for a person). */
  byAdvice: boolean;
};

const rm = (sen: number) =>
  `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const covers = (b: PayableBatch, day: string) => day >= b.periodFrom && day <= b.periodTo;

/**
 * The statements that add up to one credit, EXACTLY — and only when there is
 * one way to do it.
 *
 * Public Bank's real shape: one advice of 10 Aug pays for trading on the 7th,
 * 8th and 9th (migration 0335's header). Without this the operator is told his
 * credit is too big for the statement he picked and given no way to do the
 * right thing, which is what the rig showed.
 *
 * Two rules, and both are about NOT guessing:
 *
 *   • only an EXACT sum counts. A near-miss is a difference, and a difference
 *     is the thing this module exists to surface, not to absorb;
 *   • if two different sets of statements both add up, nothing is suggested.
 *     "Some three of these five" is not an answer a person can check.
 *
 * Bounded on purpose — subsets of at most 4 from at most 12 statements is 794
 * combinations, and a payout spanning more than four of them is rare enough to
 * be worth a human's eye anyway.
 */
export function exactCombination(batches: PayableBatch[], targetSen: number): PayableBatch[] {
  const MAX_POOL = 12;
  const MAX_PICK = 4;
  const pool = [...batches].sort((a, b) => a.periodFrom.localeCompare(b.periodFrom)).slice(0, MAX_POOL);

  const found: PayableBatch[][] = [];
  const walk = (from: number, picked: PayableBatch[], sum: number) => {
    if (found.length > 1) return;
    if (sum === targetSen && picked.length > 1) { found.push([...picked]); return; }
    if (picked.length >= MAX_PICK || from >= pool.length) return;
    for (let i = from; i < pool.length; i += 1) {
      const b = pool[i]!;
      picked.push(b);
      walk(i + 1, picked, sum + b.outstandingSen);
      picked.pop();
      if (found.length > 1) return;
    }
  };
  walk(0, [], 0);

  return found.length === 1 ? found[0]! : [];
}

/**
 * The statements one advice pays, resolved against the statements still owed
 * money — or null when the advice does not answer for this credit.
 *
 * The advice is trusted only when everything lines up: every day it names is
 * covered by a reconciled statement, each statement's outstanding is exactly
 * the advice's figure for its day(s), and the parts reach the advice's own
 * total. Anything less means the books have moved since the advice was written
 * — a report re-opened, a partial credit recorded — and then the advice is
 * history, not an answer, and the search below takes over.
 */
function adviceAllocation(
  advice: PayoutAdviceForMatch, payable: PayableBatch[],
): Array<{ batch: PayableBatch; amountSen: number }> | null {
  const perBatch = new Map<number, { batch: PayableBatch; amountSen: number }>();
  for (const day of advice.days) {
    const batch = payable.find((b) => covers(b, day.settledOn));
    if (!batch) return null;
    const at = perBatch.get(batch.id);
    if (at) at.amountSen += day.netSen;
    else perBatch.set(batch.id, { batch, amountSen: day.netSen });
  }
  const parts = [...perBatch.values()];
  if (parts.length === 0) return null;
  if (parts.some((p) => p.amountSen !== p.batch.outstandingSen)) return null;
  /* Day rows that do not reach the advice's own total are a partial record —
     an allocation built from them would book less than the credit. */
  if (parts.reduce((s, p) => s + p.amountSen, 0) !== advice.netSen) return null;
  return parts.sort((a, b) => a.batch.periodFrom.localeCompare(b.batch.periodFrom));
}

/**
 * Decide every movement.
 *
 * The order of the tests is the point: a statement is claimed only when ONE
 * candidate can be, and every other outcome says what a person has to look at
 * rather than picking the nearest number. Money is not matched by proximity —
 * and where the acquirer has WRITTEN DOWN what a credit pays (the payment
 * advice), that answer outranks every inference here.
 */
export function matchBankMovements(input: {
  movements: BankMovement[];
  rules: BankRecognitionRule[];
  batches: PayableBatch[];
  payouts?: PayoutAdviceForMatch[];
}): BankDecision[] {
  const { movements, rules, batches, payouts } = input;

  return movements.map((movement): BankDecision => {
    const base = {
      movement, batchId: null, split: [] as Array<{ batchId: number; amountSen: number }>,
      candidates: [] as PayableBatch[],
      acquirerCode: null, tradingDate: null, merchantNo: null, clue: null, byAdvice: false,
    };

    /* Money going OUT is never an acquirer paying us. Said here rather than
       relied upon: an acquirer's own charge line reads exactly like its payout
       to a pattern, and only the sign tells them apart. */
    if (movement.amountSen <= 0) return { ...base, kind: 'OTHER' };

    const seen = recogniseAcquirer(rules, movement);
    if (!seen) return { ...base, kind: 'OTHER' };

    const mine = batches.filter((b) => b.acquirerCode === seen.acquirerCode && b.outstandingSen !== 0);
    const named = { ...base, acquirerCode: seen.acquirerCode, tradingDate: seen.tradingDate, merchantNo: seen.merchantNo };

    if (mine.length === 0) {
      return {
        ...named, kind: 'PAYOUT_NO_BATCH', candidates: [],
        clue: `${seen.acquirerCode} paid ${rm(movement.amountSen)}`
          + (seen.tradingDate ? ` for ${seen.tradingDate}` : '')
          + ', and no reconciled report of theirs is waiting for money. Reconcile the merchant report first.',
      };
    }

    /* THE ADVICE, before any inference. Public Bank writes down which days one
       credit pays; when an uploaded advice names this exact amount and its days
       resolve cleanly onto waiting statements, that IS the answer — written by
       the party paying. It is also the only path with no ceiling: a payout
       spanning ten reports needs no combination search, because nobody is
       searching. Two advices for the same amount is the one ambiguity left, and
       the credit's own day settles it or nobody does. */
    const usable = (payouts ?? [])
      .filter((p) => p.acquirerCode === seen.acquirerCode && p.netSen === movement.amountSen)
      .map((p) => ({ advice: p, parts: adviceAllocation(p, mine) }))
      .filter((x): x is { advice: PayoutAdviceForMatch; parts: Array<{ batch: PayableBatch; amountSen: number }> } =>
        x.parts !== null);
    const onAdviceDay = usable.filter((x) => x.advice.adviceDate === movement.bookedOn);
    const answered = usable.length === 1 ? usable[0]! : onAdviceDay.length === 1 ? onAdviceDay[0]! : null;
    if (answered) {
      const { advice, parts } = answered;
      const saying = `${seen.acquirerCode}'s payment advice${advice.adviceDate ? ` of ${advice.adviceDate}` : ''}`;
      if (parts.length === 1) {
        const b = parts[0]!.batch;
        return {
          ...named, kind: 'PAYOUT', batchId: b.id, candidates: [b], byAdvice: true,
          clue: `${saying} says this ${rm(movement.amountSen)} credit pays ${b.fileName ?? `report ${b.id}`}.`,
        };
      }
      return {
        ...named,
        kind: 'PAYOUT_SPLIT',
        byAdvice: true,
        candidates: parts.map((p) => p.batch),
        split: parts.map((p) => ({ batchId: p.batch.id, amountSen: p.amountSen })),
        clue: `${saying} says this ${rm(movement.amountSen)} credit pays ${parts.length} reports — `
          + `${parts.map((p) => `${p.batch.fileName ?? `report ${p.batch.id}`} ${rm(p.amountSen)}`).join(' + ')}.`
          + ' Check them and record it.',
      };
    }

    const onDay = seen.tradingDate ? mine.filter((b) => covers(b, seen.tradingDate!)) : [];
    const pool = onDay.length > 0 ? onDay : mine;
    const exact = pool.filter((b) => b.outstandingSen === movement.amountSen);

    if (exact.length === 1) {
      const b = exact[0]!;
      return {
        ...named, kind: 'PAYOUT', batchId: b.id, candidates: [b],
        clue: `${rm(movement.amountSen)} is exactly what ${b.fileName ?? `report ${b.id}`} is still owed`
          + (seen.tradingDate && covers(b, seen.tradingDate) ? `, and the bank names ${seen.tradingDate}.` : '.'),
      };
    }

    if (exact.length > 1) {
      return {
        ...named, kind: 'PAYOUT_UNSURE', candidates: exact,
        clue: `${exact.length} of ${seen.acquirerCode}'s reports are owed exactly ${rm(movement.amountSen)}. Pick the one this credit is for.`,
      };
    }

    const together = exactCombination(mine, movement.amountSen);
    if (together.length > 0) {
      return {
        ...named,
        kind: 'PAYOUT_SPLIT',
        candidates: together,
        split: together.map((b) => ({ batchId: b.id, amountSen: b.outstandingSen })),
        clue: `${together.length} of ${seen.acquirerCode}'s reports add up to ${rm(movement.amountSen)} exactly`
          + ` — ${together.map((b) => `${b.fileName ?? `report ${b.id}`} ${rm(b.outstandingSen)}`).join(' + ')}.`
          + ' Check them and record it.',
      };
    }

    if (onDay.length === 1) {
      const b = onDay[0]!;
      return {
        ...named, kind: 'PAYOUT_UNSURE', candidates: [b],
        clue: `The bank names ${seen.tradingDate}, which is ${b.fileName ?? `report ${b.id}`}`
          + `, but that report is owed ${rm(b.outstandingSen)} and this credit is ${rm(movement.amountSen)}. Check before recording it.`,
      };
    }

    return {
      ...named, kind: 'PAYOUT_UNSURE', candidates: pool,
      clue: `${seen.acquirerCode} paid ${rm(movement.amountSen)}`
        + (seen.tradingDate ? ` for ${seen.tradingDate}` : '')
        + `, and no single report of theirs is owed that. ${pool.length} are still waiting — choose, or record it against more than one.`,
    };
  });
}

/* ── The bank's DuitNow QR credit (owner 2026-11-09) ─────────────────────────
   「这个hlbb merchant 的0000PP 是qr direct 去bank 的，不算卡机的」. Hong Leong
   pays a day's QR money as one credit that reads exactly like its card payout
   ("00005992284 MERCHAN T 20261031"), but the money is already in the books:
   each QR sale was keyed Online and booked straight to the bank. Booked again
   as a payout it would be in the bank twice. So the credit is matched to those
   sales' entries — one movement, several entries — and the merchant's QR report
   says which: the one QR report covering the bank's trading day whose QR lines
   make the credit to the sen. Offered ready only when every line of it is linked
   to its sale on Merchant Recon, every sale has its live entry on THIS bank
   account, and no other bank line holds one; otherwise it says what is missing.
   A ready one is applied by itself (owner 2026-11-17: 我只要对一边 —
   accounting-bank applyMerchantAgreedMatches); one that is not waits for a person. */

export type QrReportForMatch = {
  batchId: number; fileName: string | null; acquirerCode: string; periodFrom: string; periodTo: string;
  lines: Array<{ lineNo: number; txnDate: string; grossSen: number; linked: boolean }>;
  sales: Array<{ docNo: string | null; amountSen: number; jeNo: string | null; accounts: string[] }>;
};

export type QrSales = {
  batchId: number; fileName: string | null; tradingDate: string | null;
  sales: Array<{ docNo: string | null; amountSen: number; jeNo: string | null }>;
  waiting: Array<{ lineNo: number; txnDate: string; grossSen: number }>;
  jeNos: string[];
  ready: boolean;
  clue: string;
};

export function qrSalesFor(
  movement: { amountSen: number; description: string; reference: string | null },
  rules: BankRecognitionRule[],
  reports: QrReportForMatch[],
  claimed: ReadonlySet<string>,
  accountCode: string,
): QrSales | null {
  if (movement.amountSen <= 0) return null;
  const seen = recogniseAcquirer(rules, movement);
  if (!seen) return null;
  const day = seen.tradingDate;
  const fits = reports.filter((r) => r.acquirerCode === seen.acquirerCode
    && (day == null || (day >= r.periodFrom && day <= r.periodTo))
    && r.lines.reduce((s, l) => s + l.grossSen, 0) === movement.amountSen);
  if (fits.length !== 1) return null;
  const r = fits[0]!;

  const waiting = r.lines.filter((l) => !l.linked).map(({ lineNo, txnDate, grossSen }) => ({ lineNo, txnDate, grossSen }));
  const noEntry = r.sales.filter((s) => !s.jeNo);
  const elsewhere = r.sales.filter((s) => s.jeNo && !s.accounts.includes(accountCode));
  const held = r.sales.filter((s) => s.jeNo && claimed.has(s.jeNo));
  const salesSen = r.sales.reduce((s, x) => s + x.amountSen, 0);
  const ready = waiting.length === 0 && r.sales.length > 0 && noEntry.length === 0
    && elsewhere.length === 0 && held.length === 0 && salesSen === movement.amountSen;

  const what = `DuitNow QR money${day ? ` for ${day}` : ''} — ${r.fileName ?? `report ${r.batchId}`}`;
  const docs = (list: QrReportForMatch['sales']) => list.map((s) => s.docNo ?? 'a sale').join(', ');
  const clue = ready
    ? `${what}: ${r.sales.map((s) => `${s.docNo ?? 'a sale'} ${rm(s.amountSen)}`).join(' + ')}, already in the books on this account. These are those entries.`
    : waiting.length > 0
      ? `${what}: link the sale for ${waiting.map((l) => `line ${l.lineNo} (${rm(l.grossSen)})`).join(', ')} on Merchant Recon first.`
      : noEntry.length > 0
        ? `${what}: ${docs(noEntry)} has no entry in the books yet.`
        : elsewhere.length > 0
          ? `${what}: ${elsewhere.map((s) => `${s.docNo ?? 'a sale'} is booked to ${s.accounts.join(' / ') || 'no bank'}`).join('; ')}, not ${accountCode}.`
          : held.length > 0
            ? `${what}: ${docs(held)} is already matched to another bank line — undo that match first.`
            : `${what}: the linked sales come to ${rm(salesSen)}, not ${rm(movement.amountSen)}.`;
  return {
    batchId: r.batchId, fileName: r.fileName, tradingDate: day,
    sales: r.sales.map(({ docNo, amountSen, jeNo }) => ({ docNo, amountSen, jeNo })),
    waiting,
    jeNos: ready ? r.sales.map((s) => s.jeNo!) : [],
    ready,
    clue,
  };
}

export type EntryCandidateSource = {
  jeNo: string;
  entryDate: string;
  sourceType: string | null;
  sourceDocNo: string | null;
  debitSen: number;
  creditSen: number;
  partyName?: string | null;
  notes?: string | null;
};

export type EntryCandidate = EntryCandidateSource & {
  amountSen: number;
  daysApart: number;
  /** Outside the week: a voucher written long before the bank paid it. Only
      ever offered for a person to choose, never matched without asking. */
  late?: boolean;
};

export const ENTRY_MATCH_WINDOW_DAYS = 7;

/** How long a payment voucher may wait for the bank and still be offered
    (owner 2026-12-15, on October's wifi vouchers paid in November: 「some
    payment vouchers are issued already but might take a long time to proceed
    bank transaction」). Money OUT only, and only an entry dated BEFORE the
    bank's day — a voucher is written, then paid. Offered to choose, never
    matched by the obvious-ones rule, which keeps to the week. */
export const ENTRY_PAID_LATER_DAYS = 183;

const DAY_MS = 86_400_000;
const daysBetween = (a: string, b: string): number =>
  Math.round(Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / DAY_MS);

/**
 * The entries this movement could be, best first.
 *
 * `claimed` is every je_no some movement already points at — including this
 * statement's own, so an entry cannot be offered twice on one screen.
 *
 * `paidLaterDays`, when given, also offers a payment's entries written up to
 * that many days before the bank paid them, marked `late`, after the week's.
 * Left out, only the week is offered — the obvious-ones rule calls it so.
 */
export function entryCandidatesFor(
  movement: { bookedOn: string; amountSen: number },
  ledger: EntryCandidateSource[],
  claimed: ReadonlySet<string>,
  opts: { paidLaterDays?: number } = {},
): EntryCandidate[] {
  /* A movement with no date cannot be windowed, and a window is the only thing
     keeping an equal amount from being a coincidence. Offer nothing rather than
     offer everything. */
  if (!/^\d{4}-\d{2}-\d{2}$/.test(movement.bookedOn)) return [];
  const paidLater = movement.amountSen < 0 ? Math.max(opts.paidLaterDays ?? 0, ENTRY_MATCH_WINDOW_DAYS) : ENTRY_MATCH_WINDOW_DAYS;

  const out: EntryCandidate[] = [];
  for (const e of ledger) {
    if (claimed.has(e.jeNo)) continue;
    const amountSen = e.debitSen - e.creditSen;
    if (amountSen !== movement.amountSen) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.entryDate)) continue;
    const daysApart = daysBetween(e.entryDate, movement.bookedOn);
    if (daysApart <= ENTRY_MATCH_WINDOW_DAYS) { out.push({ ...e, amountSen, daysApart }); continue; }
    if (e.entryDate < movement.bookedOn && daysApart <= paidLater) out.push({ ...e, amountSen, daysApart, late: true });
  }

  return out.sort((a, b) =>
    a.daysApart - b.daysApart
    || a.entryDate.localeCompare(b.entryDate)
    || a.jeNo.localeCompare(b.jeNo));
}

export function olderPaymentsWaiting<T extends EntryCandidateSource>(
  ledger: T[],
  opts: { periodFrom: string; shown: ReadonlySet<string>; claimed: ReadonlySet<string>; days: number },
): T[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(opts.periodFrom)) return [];
  const out: T[] = [];
  for (const e of ledger) {
    if (opts.shown.has(e.jeNo) || opts.claimed.has(e.jeNo)) continue;
    if (e.creditSen - e.debitSen <= 0) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.entryDate) || e.entryDate >= opts.periodFrom) continue;
    if (daysBetween(e.entryDate, opts.periodFrom) > opts.days) continue;
    out.push(e);
  }
  return out.sort((a, b) => b.entryDate.localeCompare(a.entryDate) || a.jeNo.localeCompare(b.jeNo));
}

const STARTS_WITH_DATE = /^20[2-3]\d(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/;
const longNumbersIn = (text: string): string[] =>
  [...new Set((String(text).match(/\d{6,}/g) ?? []).filter((n) => !STARTS_WITH_DATE.test(n)))];

export function numbersAgree(bankText: string, entryText: string | null | undefined): boolean {
  const bank = longNumbersIn(bankText);
  const entry = longNumbersIn(entryText ?? '');
  return entry.some((n) => bank.some((b) => b === n || (n.length >= 8 && b.startsWith(n))));
}

export function withDetail<T extends EntryCandidate>(
  candidates: T[], bankText: string, detailOf: ReadonlyMap<string, string>,
): Array<T & { detail: string | null; numberAgrees: boolean }> {
  const out = candidates.map((c) => {
    const detail = detailOf.get(c.jeNo) ?? null;
    return { ...c, detail, numberAgrees: numbersAgree(bankText, detail) };
  });
  return [...out.filter((c) => c.numberAgrees), ...out.filter((c) => !c.numberAgrees)];
}

/* ── The obvious ones (docs/bugs/0814) ────────────────────────────────────────
   Owner, 2026-09-11, on a RM 45,000 rental transfer beside the one RM 45,000
   voucher in the books, to NAVINDER SINGH GILL, the bank line reading "Rental
   - Jun'26 PARVEEN AND NAVINDER": 你看着 45,000 为什么我还需要自己 manual 匹配？
   And the rule he set: 只要名字金额一样就自动都对，名字不一样不确定我可以 manual 对.

   So "never auto-applied" above gets one exception, and it is narrow: exactly
   ONE same-amount entry within the window, AND the bank's own words for the
   movement carry a word of that entry's payee. The amount alone is a
   coincidence waiting to happen (two vouchers of RM 1,000 in a week); the
   name alone matches half the ledger; the two together, with no other
   candidate, is what a person would have pressed without thinking. Days apart
   do not matter — a cheque clears when it clears. */

const NAME_STOP = new Set([
  'SDN', 'BHD', 'BERHAD', 'SDNBHD', 'ENTERPRISE', 'TRADING', 'HOLDING', 'HOLDINGS', 'PLT', 'LTD', 'LIMITED',
  'THE', 'AND', 'FOR', 'FROM', 'TO', 'AT', 'OF', 'MR', 'MRS', 'MS', 'MDM', 'MALAYSIA',
  'PAYMENT', 'PAYMENTS', 'TRANSFER', 'FUND', 'INSTANT', 'DIO', 'CIB', 'BANK', 'CASH', 'INTERNAL',
  'RENTAL', 'REFUND', 'BILL', 'JOMPAY', 'GIRO', 'ADV', 'CREDIT', 'DEBIT', 'ADVICE', 'RECEIVED',
]);

export const nameTokens = (text: string): string[] =>
  String(text).toUpperCase().replace(/[^A-Z0-9]+/g, ' ').split(' ')
    .filter((t) => t.length >= 3 && !NAME_STOP.has(t) && !/^\d+$/.test(t));

export function namesAgree(bankText: string, partyName: string | null | undefined): boolean {
  const bank = nameTokens(bankText);
  const party = nameTokens(partyName ?? '');
  if (party.length === 0) return false;
  return party.some((p) => bank.some((b) =>
    b === p || (p.length >= 5 && b.length >= 5 && (b.startsWith(p) || p.startsWith(b)))));
}

export function obviousEntryFor(
  movement: { bookedOn: string; amountSen: number; description: string; reference: string | null },
  ledger: EntryCandidateSource[],
  claimed: ReadonlySet<string>,
): EntryCandidate | null {
  const candidates = entryCandidatesFor(movement, ledger, claimed);
  if (candidates.length !== 1) return null;
  const only = candidates[0]!;
  const text = `${movement.description} ${movement.reference ?? ''}`;
  return namesAgree(text, only.partyName ?? only.notes ?? null) ? only : null;
}

const VOUCHER_NO = /\b(?:[A-Z0-9]+-)?(?:[A-Z]{0,2}PV|[A-Z]{1,2}RF|DRAFT)-\d{4}-\d{2,5}\b/g;

export function voucherNumbersIn(text: string): string[] {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a bank line's words come off a parsed file; the type promises more than the file does
  return [...new Set(String(text ?? '').toUpperCase().match(VOUCHER_NO) ?? [])];
}

export const withoutCompanyPrefix = (no: string): string =>
  String(no).toUpperCase().replace(/^[A-Z0-9]+-(?=(?:[A-Z]{0,2}PV|[A-Z]{1,2}RF|DRAFT)-\d{4}-)/, '');

export function voucherEntryFor(
  movement: { bookedOn: string; amountSen: number; description: string; reference: string | null },
  ledger: EntryCandidateSource[],
  claimed: ReadonlySet<string>,
  formerNumbers: ReadonlyMap<string, readonly string[]> = new Map(),
): EntryCandidate | null {
  if (!(movement.amountSen < 0)) return null;
  const named = voucherNumbersIn(`${movement.description} ${movement.reference ?? ''}`);
  if (named.length === 0) return null;
  const wanted = new Set<string>();
  for (const no of named) {
    for (const formal of formerNumbers.get(no) ?? formerNumbers.get(withoutCompanyPrefix(no)) ?? []) wanted.add(String(formal).toUpperCase());
    if (!/(^|-)DRAFT-/.test(no)) wanted.add(no);
  }
  const hits = ledger.filter((e) => e.sourceType === 'PV' && e.sourceDocNo != null && !claimed.has(e.jeNo)
    && e.debitSen - e.creditSen === movement.amountSen
    && (wanted.has(String(e.sourceDocNo).toUpperCase()) || wanted.has(withoutCompanyPrefix(e.sourceDocNo))));
  if (hits.length !== 1) return null;
  const hit = hits[0]!;
  const daysApart = /^\d{4}-\d{2}-\d{2}$/.test(hit.entryDate) && /^\d{4}-\d{2}-\d{2}$/.test(movement.bookedOn)
    ? daysBetween(hit.entryDate, movement.bookedOn) : 0;
  return { ...hit, amountSen: hit.debitSen - hit.creditSen, daysApart };
}

/* ── A movement the bank itself reversed (docs/bugs/0817) ─────────────────────
   Hong Leong, 04/06/2026: 2990's RM 2,872.75 instant transfer to its own
   Alliance account failed, and the bank put the money back the same day —
   description "CIB Instant Transfer Reversal", the SAME transaction reference
   as the transfer it undid. A second transfer under a fresh reference went
   through. The pair is the bank's own business: no entry in the books is
   either half of it, and the transfer voucher is the retry's (owner: 这两笔是
   contra 的，bank transaction fail).

   The bank's word, the bank's reference, the money cancelling to the sen, and
   the reversal no earlier than what it reverses — the four together, or no
   pair. A reversal takes ONE original, the earliest still unpaired; an
   original is never paired twice. Within one statement only: the two lines
   sit on the same page the operator is holding. */
export type ReversalSource = {
  id: number; lineNo: number; bookedOn: string; description: string; reference: string | null; amountSen: number;
};
export type ReversalPair<T> = { original: T; reversal: T };

const isBankReversal = (description: string): boolean => /\breversal\b/i.test(description);
const referenceKey = (reference: string | null): string | null => {
  const key = String(reference ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
  return key.length > 0 ? key : null;
};

export function bankReversalPairs<T extends ReversalSource>(lines: readonly T[]): ReversalPair<T>[] {
  const ordered = [...lines].sort((a, b) => a.bookedOn.localeCompare(b.bookedOn) || a.lineNo - b.lineNo);
  const taken = new Set<number>();
  const pairs: ReversalPair<T>[] = [];
  for (const reversal of ordered) {
    if (!isBankReversal(reversal.description) || reversal.amountSen === 0) continue;
    const key = referenceKey(reversal.reference);
    if (key === null) continue;
    const original = ordered.find((l) =>
      l.id !== reversal.id && !taken.has(l.id) && !isBankReversal(l.description)
      && referenceKey(l.reference) === key
      && l.amountSen === -reversal.amountSen
      && l.bookedOn <= reversal.bookedOn);
    if (!original) continue;
    taken.add(original.id);
    taken.add(reversal.id);
    pairs.push({ original, reversal });
  }
  return pairs;
}
