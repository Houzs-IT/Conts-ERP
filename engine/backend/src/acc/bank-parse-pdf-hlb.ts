// ----------------------------------------------------------------------------
// acc/bank-parse-pdf-hlb — Hong Leong's two PDFs, read into the shape the CSV
// reader hands over (finance, 31 Dec 2026: "there will be 2 ways to upload the
// statement, 1 by transaction statement then another 1 by monthly statement").
//
// THE TRANSACTION STATEMENT ("Transaction_Statement_*.pdf") — any days, from
// Hong Leong Connect, oldest first, ten narrow columns:
//   Transaction Date | Remarks | Cheque No. | Sender / Receiver Name |
//   Recipient Reference | Other Payment Details | Payment Amount | Credit
//   Amount | Balance | Branch Code
// under "Statement Period : 01/12/2026-30/12/2026" and "Prior Day Balance :".
// Each row is a block of short remark lines, its date and figures at the
// block's middle; blocks stand apart by a wider gap. EVERY row prints its
// balance, so every row is checked, not only the file's two ends.
//
// THE MONTHLY STATEMENT ("HLB PRIMEBIZ CURRENT ACCOUNT-i") — Date |
// Transaction Description | Deposit | Withdrawal | Balance, opening on
// "Balance from previous statement", the balance printed on a day's last row.
//
// Both say the same movements: the monthly adds "at KLM" and drops nothing.
// ----------------------------------------------------------------------------

import type { BankLine, BankParseResult } from './bank-parse';
import type { PdfLine, PdfStatement } from './bank-parse-pdf';

const MONEY = /^(?:\d[\d,]*)?\.\d{2}$/;
const senOf = (raw: string): number | null => {
  const s = raw.trim();
  if (!MONEY.test(s)) return null;
  const n = Math.round(Number(s.replace(/,/g, '')) * 100);
  return Number.isSafeInteger(n) ? n : null;
};
const rm = (sen: number) =>
  `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** "01/12/2026" or "01-12-2026" → 2026-12-01. */
const dayOf = (raw: string): string | null => {
  const m = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(raw.trim());
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12 || Number(m[1]) < 1 || Number(m[1]) > 31) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
};
const textOf = (l: PdfLine): string => l.cells.map((c) => c.t.trim()).join(' ');

/* ── Words cut by a narrow column ───────────────────────────────────────────
   The transaction statement prints 8pt Helvetica in columns about 50pt wide.
   A word that fits moves whole to the next line; only a longer one is cut, and
   then the line it leaves is full (eleven figures, 48.9pt, fit; a twelfth does not). So "21030706080" + "8" is one TNB account
   and "NIUM SDN." + "BHD." is two words: the next character would have fitted.
   A line ending on a hyphen carries on ("TC-HPV-" + "2611-199"). */
const COLUMN_WIDTH = 49;
const NARROW: Record<string, number> = {
  i: 222, j: 222, l: 222, I: 278, t: 278, f: 278, r: 333, ' ': 278, '.': 278, ',': 278, '/': 278, ':': 278,
  '-': 333, '(': 333, ')': 333, c: 500, k: 500, s: 500, v: 500, x: 500, y: 500, z: 500, J: 500,
  m: 833, w: 722, M: 833, W: 944, F: 611, L: 556, T: 611, Z: 611, G: 778, O: 778, Q: 778,
  C: 722, D: 722, H: 722, N: 722, R: 722, U: 722, '&': 667, '@': 1015, "'": 191, '*': 389,
};
const widthOf = (s: string): number =>
  [...s].reduce((w, ch) => w + (NARROW[ch] ?? (/[A-Z]/.test(ch) ? 667 : 556)), 0) * 8 / 1000;
/** Cut mid-word: the line is full, and the word it makes with the next line is itself too long for the column —
    "JomPAY Bill" is as full, but "Payment" is a word of its own that simply moved down. */
const cutsWord = (above: string, below: string): boolean =>
  /^[A-Za-z0-9]/.test(below) && widthOf(above + below.charAt(0)) > COLUMN_WIDTH
  && widthOf(`${above.split(' ').at(-1) ?? ''}${below.split(' ')[0] ?? ''}`) > COLUMN_WIDTH;
export function joinWrapped(parts: readonly string[]): string {
  let out = '';
  let last = '';
  for (const part of parts) {
    const cut = last !== '' && !/\s$/.test(last) && !/^\s/.test(part)
      && (last.endsWith('-') || cutsWord(last, part));
    out += out === '' || cut ? part : ` ${part}`;
    last = part;
  }
  return out.replace(/\s+/g, ' ').trim();
}

/** The remarks repeat the reference, the details and the name, line for line. Each is joined on its own, so a full
    line at the end of one never runs into the next ("…2612020108Y" + "TENAGA"). */
function joinRemarks(remarks: readonly string[], fields: ReadonlyArray<readonly string[]>): string {
  const cuts = new Set<number>([0]);
  for (const f of fields) {
    if (f.length === 0) continue;
    const at = remarks.findIndex((_, i) => f.every((t, k) => remarks[i + k]?.trim() === t.trim()));
    if (at > 0) { cuts.add(at); cuts.add(at + f.length); }
  }
  const starts = [...cuts].sort((a, b) => a - b);
  return starts.map((from, i) => joinWrapped(remarks.slice(from, starts[i + 1]))).filter(Boolean).join(' ');
}

/** Column edges of the transaction statement, by where each cell starts. */
const TX = { remarks: 80, cheque: 140, name: 190, reference: 243, details: 296, payment: 350, credit: 408, balance: 460 };
/** Rows stand 12 apart where the lines of one row stand 8. */
const ROW_GAP = 10;

function parseTransactionStatement(pdf: PdfStatement): BankParseResult {
  let opening: number | null = null;
  let period: { from: string; to: string } | null = null;
  const lines: BankLine[] = [];
  let running: number | null = null;

  for (const [pageAt, page] of pdf.pages.entries()) {
    /* The headings are on the first page only; the rows start under "Name | Details". */
    let top = Infinity;
    if (pageAt === 0) {
      for (const l of page.lines) {
        const t = textOf(l);
        const p = /Statement Period\s*:\s*(\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})/.exec(t);
        if (p) { const from = dayOf(p[1]!); const to = dayOf(p[2]!); if (from && to) period = { from, to }; }
        const b = /Prior Day Balance\s*:\s*(-?)([\d,]*\.\d{2})/.exec(t);
        if (b) { const v = senOf(b[2]!); if (v != null) opening = b[1] ? -v : v; }
        if (/\bBranch\b|\bAmount\b|\bDetails\b/.test(t) && l.cells.every((c) => !MONEY.test(c.t.trim()))) top = Math.min(top, l.y);
      }
    }
    const foot = page.lines.filter((l) => /^Disclaimer\s*:/.test(textOf(l))).map((l) => l.y);
    const body = page.lines.filter((l) => l.y < top && l.y > Math.max(0, ...foot));
    const blocks: PdfLine[][] = [];
    for (const l of body) {
      if (!l.cells.some((c) => c.x >= TX.remarks && c.x < TX.cheque)) continue;
      const open = blocks.at(-1);
      const above = open?.at(-1);
      if (open && above && above.y - l.y <= ROW_GAP) open.push(l); else blocks.push([l]);
    }
    const spans = blocks.map((b) => ({ hi: b[0]!.y + 5, lo: b[b.length - 1]!.y - 5 }));
    /* Money the blocks do not hold is a row this reader did not see: refused, never dropped. */
    const figures = body.filter((l) => l.cells.some((c) => c.x >= TX.payment && c.x < TX.balance && MONEY.test(c.t.trim())));
    if (figures.some((l) => !spans.some((s) => l.y <= s.hi && l.y >= s.lo))) {
      return { ok: false, reason: `Page ${pageAt + 1} carries an amount with no remarks beside it. The file was not loaded.` };
    }
    for (const span of spans) {
      const rows = body.filter((l) => l.y <= span.hi && l.y >= span.lo);
      const column = (from: number, to: number) => rows.flatMap((l) => l.cells.filter((c) => c.x >= from && c.x < to).map((c) => c.t));
      const where = `Page ${pageAt + 1}, row ${lines.length + 1}`;
      const bookedOn = column(0, TX.remarks).map(dayOf).find((d) => d != null) ?? null;
      const amounts = rows.flatMap((l) => l.cells.filter((c) => c.x >= TX.payment && c.x < TX.balance && MONEY.test(c.t.trim())));
      const printed = column(TX.balance, 1000).map((t) => /^(-?)([\d,]*\.\d{2})/.exec(t.trim())).find((m) => m != null);
      const balance = printed ? senOf(printed[2]!) : null;
      const amount = amounts.length === 1 ? senOf(amounts[0]!.t) : null;
      if (!bookedOn || amount == null || balance == null) {
        return { ok: false, reason: `${where}: its date, amount or balance could not be read. The file was not loaded.` };
      }
      const amountSen = amounts[0]!.x < TX.credit ? -amount : amount;
      const balanceSen = printed![1] ? -balance : balance;
      /* THE CHECK, row by row: a row misread or missed stops here, named. */
      if (running == null) running = opening ?? balanceSen - amountSen;
      running += amountSen;
      if (running !== balanceSen) {
        return { ok: false, reason: `${where} (${bookedOn}, ${rm(amount)}) should leave ${rm(running)}, but the statement prints ${rm(balanceSen)}. A row was misread or a page is missing; the file was not loaded.` };
      }
      if (amountSen === 0) continue;
      const fields = [column(TX.name, TX.reference), column(TX.reference, TX.details), column(TX.details, TX.payment)];
      lines.push({
        lineNo: lines.length + 1, bookedOn, amountSen, balanceSen,
        description: joinRemarks(column(TX.remarks, TX.cheque), fields).replace(/\s+NA$/, ''),
        reference: fields.map(joinWrapped).filter(Boolean).join(' ') || null,
      });
    }
  }
  if (lines.length === 0 && opening == null) return { ok: false, reason: 'No transaction rows were found on this Hong Leong transaction statement.' };
  return resultOf(lines, opening ?? (lines[0]!.balanceSen! - lines[0]!.amountSen), running ?? opening!, period);
}

/** Column edges of the monthly statement. */
const MONTHLY = { description: 95, deposit: 345, withdrawal: 420, balance: 500 };

function parseMonthlyStatement(pdf: PdfStatement): BankParseResult {
  let period: { from: string; to: string } | null = null;
  let opening: number | null = null;
  let running = 0;
  const lines: BankLine[] = [];
  let current: BankLine | null = null;
  const said = new Map<BankLine, string[]>();

  for (const [pageAt, page] of pdf.pages.entries()) {
    let inTable = false;
    for (const l of page.lines) {
      const t = textOf(l);
      const p = /(\d{2})\/(\d{2})\/(\d{2})\s*-\s*(\d{2})\/(\d{2})\/(\d{2})$/.exec(t);
      if (!inTable && p) period = { from: `20${p[3]}-${p[2]}-${p[1]}`, to: `20${p[6]}-${p[5]}-${p[4]}` };
      if (/^Tarikh\b.*\bBaki$/.test(t)) { inTable = true; continue; }
      if (!inTable) continue;
      const balanceCell = l.cells.find((c) => c.x >= MONTHLY.balance && senOf(c.t) != null);
      if (/^Balance from previous statement/.test(t)) {
        opening = balanceCell ? senOf(balanceCell.t) : null;
        running = opening ?? 0;
        continue;
      }
      const bookedOn = l.cells[0] && l.cells[0].x < MONTHLY.description ? dayOf(l.cells[0].t) : null;
      const amountCell = l.cells.find((c) => c.x >= MONTHLY.deposit && c.x < MONTHLY.balance && senOf(c.t) != null);
      const words = l.cells.filter((c) => c.x >= MONTHLY.description && c.x < MONTHLY.deposit).map((c) => c.t.trim()).filter(Boolean).join(' ');
      if (bookedOn && amountCell) {
        const amount = senOf(amountCell.t)!;
        const amountSen = amountCell.x < MONTHLY.withdrawal ? amount : -amount;
        const balanceSen = balanceCell ? senOf(balanceCell.t) : null;
        running += amountSen;
        if (opening != null && balanceSen != null && running !== balanceSen) {
          return { ok: false, reason: `Page ${pageAt + 1}: the rows up to ${bookedOn} come to ${rm(running)}, but the statement prints ${rm(balanceSen)}. A row was misread or a page is missing; the file was not loaded.` };
        }
        current = { lineNo: lines.length + 1, bookedOn, description: words, reference: null, amountSen, balanceSen };
        lines.push(current);
        said.set(current, []);
        continue;
      }
      if (current && words && !amountCell && l.cells.every((c) => c.x >= MONTHLY.description && c.x < MONTHLY.deposit)) said.get(current)!.push(words);
      /* Anything under the table's last row (totals, notices) is not a movement's words. */
      else if (l.cells.some((c) => c.x < MONTHLY.description)) current = null;
    }
  }
  if (opening == null) return { ok: false, reason: 'This Hong Leong statement prints no "Balance from previous statement". The file was not loaded.' };
  /* The day's last row prints the balance, so the last row must: without it a missing page would go unseen. */
  if (lines.length > 0 && lines[lines.length - 1]!.balanceSen == null) {
    return { ok: false, reason: 'The last row of this Hong Leong statement prints no balance, so a page may be missing. The file was not loaded.' };
  }
  for (const [line, words] of said) line.reference = words.join(' ') || null;
  return resultOf(lines, opening, running, period);
}

function resultOf(lines: BankLine[], openingBalanceSen: number, closingBalanceSen: number, period: { from: string; to: string } | null): BankParseResult {
  const first = lines[0]?.bookedOn ?? period?.from;
  const last = lines[lines.length - 1]?.bookedOn ?? period?.to;
  if (!first || !last) return { ok: false, reason: 'This Hong Leong statement prints no period and no transactions. The file was not loaded.' };
  const inSen = lines.reduce((s, l) => s + Math.max(0, l.amountSen), 0);
  const outSen = lines.reduce((s, l) => s + Math.max(0, -l.amountSen), 0);
  return {
    ok: true, lines, inSen, outSen, netSen: inSen - outSen, openingBalanceSen, closingBalanceSen, skippedLines: 0,
    periodFrom: period?.from ?? first, periodTo: period?.to ?? last,
  };
}

export type HongLeongKind = 'TRANSACTION' | 'MONTHLY';
const KIND_NAME: Record<HongLeongKind, string> = { TRANSACTION: 'transaction statement', MONTHLY: 'monthly statement' };

/** Which of the two a file is, by what only it prints; null when it prints neither. The CSVs say the same words, and a
    transaction statement whose top rows were cut off still has its own headings. */
const kindOf = (lines: readonly string[]): HongLeongKind | null => {
  if (lines.some((t) => /Balance from previous statement/i.test(t))) return 'MONTHLY';
  if (lines.some((t) => /Prior Day Balance/i.test(t) || (/Remarks/i.test(t) && /Sender/i.test(t)))) return 'TRANSACTION';
  return null;
};

/** The person chose one of the two and the file is the other: said by name, nothing loaded (finance, 31 Dec 2026). */
export function otherHongLeongKind(chosen: unknown, file: { pdf: PdfStatement | null; content: string }): string | null {
  if (chosen !== 'TRANSACTION' && chosen !== 'MONTHLY') return null;
  const is = kindOf(file.pdf ? (file.pdf.pages[0]?.lines ?? []).map(textOf) : file.content.split(/\r?\n/, 40));
  if (is == null || is === chosen) return null;
  return `This file is a Hong Leong ${KIND_NAME[is]}, not a ${KIND_NAME[chosen]}. Choose "${KIND_NAME[is].replace(/^./, (c) => c.toUpperCase())}" above and upload it again.`;
}

export function parseHongLeong(pdf: PdfStatement): BankParseResult {
  const kind = kindOf((pdf.pages[0]?.lines ?? []).map(textOf));
  if (kind === 'TRANSACTION') return parseTransactionStatement(pdf);
  if (kind === 'MONTHLY') return parseMonthlyStatement(pdf);
  return { ok: false, reason: 'This PDF is neither a Hong Leong transaction statement ("Prior Day Balance") nor its monthly statement ("Balance from previous statement").' };
}
