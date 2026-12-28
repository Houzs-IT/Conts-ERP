import { monthWindow } from './bank-month';
import { splitCsvLine, toIsoDate, toSen } from './settlement-parse';

export type Heading = string | string[];

export type BankColumnMap = {
  date: Heading;
  description: Heading;
  reference?: Heading;
  amount?: Heading;
  debit?: Heading;
  credit?: Heading;
  indicator?: Heading;
  balance?: Heading;
  valueDate?: Heading;
};

export const DEFAULT_HEADINGS: Record<keyof BankColumnMap, string[]> = {
  date: ['Date', 'Transaction Date', 'Txn Date', 'Trans Date', 'Trx Date', 'Posting Date', 'Effect Date', 'Entry Date', 'Tarikh'],
  valueDate: ['Value Date'],
  description: ['Transaction Description', 'Description', 'Remarks', 'Trx Description', 'Transaction Type', 'Particulars', 'Details', 'Narration', 'Transaction Details', 'Butiran'],
  reference: ['Ref. No.', 'Ref No', 'Reference', 'Reference No', 'Trx Reference', 'Transaction Reference', 'Sender / Receiver Name', 'Recipient Reference', 'Receipient Reference', 'Other Payment Details', 'Payment Details', 'Beneficiary Name'],
  amount: ['Amount', 'Transaction Amount', 'Trx Amount'],
  debit: ['Withdrawal', 'Withdrawals', 'Debit', 'Debit Amount', 'Payment Amount', 'Money Out', 'Out'],
  credit: ['Deposit', 'Deposits', 'Credit', 'Credit Amount', 'Money In', 'In'],
  indicator: ['Amount Ind', 'CR/DR', 'DR/CR', 'Indicator', 'Dr/Cr'],
  balance: ['Balance', 'Running Balance', 'Ledger Balance', 'Statement Balance', 'Closing Balance'],
};

export type BankParseConfig = {
  code: string;
  delimiter?: string;
  columnMap: BankColumnMap;
  amountFormat?: 'decimal' | 'integer-sen';
  creditIndicator?: string;
  statementMonth?: string | null;
  statement_format?: string | null;
};

export type BankLine = {
  lineNo: number;
  bookedOn: string;
  description: string;
  reference: string | null;
  amountSen: number;
  balanceSen: number | null;
};

export type BankParseResult =
  | {
      ok: true;
      lines: BankLine[];
      periodFrom: string;
      periodTo: string;
      inSen: number;
      outSen: number;
      netSen: number;
      closingBalanceSen: number | null;
      openingBalanceSen: number | null;
      skippedLines: number;
    }
  | { ok: false; reason: string };

const foldHeading = (s: string) => s.replace(/[\s_.\-/()':]+/g, '').toLowerCase();

const asList = (h: Heading | undefined): string[] => (h == null ? [] : Array.isArray(h) ? h : [h]);

const findColumn = (headers: string[], role: keyof BankColumnMap, map: BankColumnMap): number => {
  const folded = headers.map(foldHeading);
  for (const name of [...asList(map[role]), ...DEFAULT_HEADINGS[role]]) {
    const i = folded.indexOf(foldHeading(name));
    if (i >= 0) return i;
  }
  return -1;
};

const findColumns = (headers: string[], role: keyof BankColumnMap, map: BankColumnMap): number[] => {
  const folded = headers.map(foldHeading);
  const out: number[] = [];
  for (const name of [...asList(map[role]), ...DEFAULT_HEADINGS[role]]) {
    const i = folded.indexOf(foldHeading(name));
    if (i >= 0 && !out.includes(i)) out.push(i);
  }
  return out;
};

/** Maybank writes 000000000171000 for RM 1,710.00: integer sen, zero-padded,
    no decimal point anywhere. Read as a decimal it becomes RM 171,000,000. */
const senFromInteger = (raw: string): number | null => {
  const s = String(raw ?? '').trim().replace(/^'/, '');
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
};

const unguard = (cell: string): string => cell.replace(/^=/, '').replace(/^'/, '').trim();

const splitLine = (line: string, delimiter: string): string[] =>
  (delimiter === ',' ? splitCsvLine(line) : line.split(delimiter).map((s) => s.trim())).map(unguard);

const OPENING_ROW = /(?:prior\s*day|opening|previous|beginning|brought\s*forward|b\/f)\s*(?:day\s*)?balance|balance\s*(?:b\/f|brought\s*forward|from\s*previous|carried\s*from)/i;

const rm = (sen: number) =>
  `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function parseBankStatement(cfg: BankParseConfig, text: string): BankParseResult {
  const fmt = (cfg.statement_format ?? 'CSV').toUpperCase();
  if (fmt !== 'CSV' && fmt !== 'TXT') {
    return { ok: false, reason: `${cfg.code} is configured to send ${fmt} statements, which this screen cannot read yet. Export the account activity as CSV and upload that.` };
  }

  const configured = cfg.delimiter ?? ',';
  let delimiter = configured;
  const map = cfg.columnMap;
  const rawLines = text.split(/\r?\n/);

  let headerAt = -1;
  let headers: string[] = [];
  const separators = [...new Set([configured, ',', '\t', ';', '|'])];
  for (const sep of separators) {
    if (headerAt >= 0) break;
    for (let i = 0; i < rawLines.length && i < 60; i += 1) {
      const cells = splitLine(rawLines[i] ?? '', sep);
      if (cells.length < 3) continue;
      if (findColumn(cells, 'date', map) >= 0 && findColumn(cells, 'description', map) >= 0) {
        delimiter = sep;
        headerAt = i;
        headers = cells;
        break;
      }
    }
  }
  if (headerAt < 0) {
    const shown = separators.map((sep) => {
      const row = rawLines.find((l) => splitLine(l, sep).filter(Boolean).length >= 3);
      return row == null ? '' : splitLine(row, sep).filter(Boolean).slice(0, 8).join(', ');
    }).find(Boolean);
    const found = shown ?? '';
    const wanted = (role: keyof BankColumnMap) => [...asList(map[role]), ...DEFAULT_HEADINGS[role]].slice(0, 3).join('" / "');
    return {
      ok: false,
      reason: `Not a ${cfg.code} account statement — no heading row with a date column ("${wanted('date')}"…) and a description column ("${wanted('description')}"…)`
        + (found ? `. The file's first row has: ${found}` : '. The file has no table in it at all.'),
    };
  }

  const iDate = findColumn(headers, 'date', map);
  const iValue = findColumn(headers, 'valueDate', map);
  const iDesc = findColumn(headers, 'description', map);
  const iRefs = findColumns(headers, 'reference', map);
  const iAmount = findColumn(headers, 'amount', map);
  const iDebit = findColumn(headers, 'debit', map);
  const iCredit = findColumn(headers, 'credit', map);
  const iInd = findColumn(headers, 'indicator', map);
  const iBal = findColumn(headers, 'balance', map);

  if (iAmount < 0 && (iDebit < 0 || iCredit < 0)) {
    const wanted = [...asList(map.amount), ...asList(map.debit), ...asList(map.credit)].filter(Boolean).slice(0, 3).join('" / "') || DEFAULT_HEADINGS.debit.slice(0, 2).join('" / "');
    return {
      ok: false,
      reason: `${cfg.code} is configured to read its amount from "${wanted}", which this file does not have. Its columns are: ${headers.filter(Boolean).join(', ')}`,
    };
  }

  const readAmount = (cells: string[]): number | null => {
    const asSen = (raw: string) => (cfg.amountFormat === 'integer-sen' ? senFromInteger(raw) : toSen(raw));
    if (iAmount >= 0) {
      const v = asSen(cells[iAmount] ?? '');
      if (v == null) return null;
      if (iInd < 0) return v;
      const ind = String(cells[iInd] ?? '').trim().toUpperCase();
      const credit = (cfg.creditIndicator ?? 'CR').toUpperCase();
      if (ind === credit) return Math.abs(v);
      if (!ind) return null;
      return -Math.abs(v);
    }
    const dr = asSen(cells[iDebit] ?? '') ?? 0;
    const cr = asSen(cells[iCredit] ?? '') ?? 0;
    if (dr === 0 && cr === 0) return null;
    return Math.abs(cr) - Math.abs(dr);
  };

  let openingExplicit: number | null = null;
  const openingIn = (cells: string[]): number | null => {
    if (!cells.some((c) => OPENING_ROW.test(c))) return null;
    if (iBal >= 0) {
      const v = toSen(cells[iBal] ?? '');
      if (v != null) return v;
    }
    for (const c of cells) {
      if (OPENING_ROW.test(c)) continue;
      const v = toSen(c);
      if (v != null) return v;
    }
    return null;
  };
  for (let i = 0; i < headerAt; i += 1) {
    const cells = splitLine(rawLines[i] ?? '', delimiter);
    const v = openingIn(cells);
    if (v != null) { openingExplicit = v; break; }
  }

  const hint = cfg.statementMonth && /^\d{4}-\d{2}$/.test(cfg.statementMonth)
    ? { year: Number(cfg.statementMonth.slice(0, 4)), month: Number(cfg.statementMonth.slice(5, 7)) }
    : null;

  const lines: BankLine[] = [];
  let skipped = 0;
  let inSen = 0;
  let outSen = 0;

  for (let i = headerAt + 1; i < rawLines.length; i += 1) {
    const raw = rawLines[i] ?? '';
    if (!raw.trim()) continue;
    const cells = splitLine(raw, delimiter);
    if (cells.filter(Boolean).length < 2) { skipped += 1; continue; }

    const dateCell = iValue >= 0 ? (cells[iValue] || cells[iDate]) : cells[iDate];
    const bookedOn = toIsoDate(dateCell ?? '', hint);
    if (!bookedOn) {
      if (openingExplicit == null) {
        const v = openingIn(cells);
        if (v != null) openingExplicit = v;
      }
      skipped += 1;
      continue;
    }

    const amountSen = readAmount(cells);
    if (amountSen == null) {
      return {
        ok: false,
        reason: `Line ${i + 1} of the ${cfg.code} statement is dated ${bookedOn} but its amount could not be read`
          + (iInd >= 0 ? ` — "${cells[iAmount] ?? ''}" marked "${cells[iInd] ?? ''}".` : ` — "${cells[iAmount] ?? cells[iCredit] ?? ''}".`),
      };
    }
    if (amountSen === 0) { skipped += 1; continue; }

    const balance = iBal >= 0 ? toSen(cells[iBal] ?? '') : null;
    if (amountSen > 0) inSen += amountSen; else outSen += -amountSen;
    lines.push({
      lineNo: i + 1,
      bookedOn,
      description: String(cells[iDesc] ?? '').replace(/\s+/g, ' ').trim(),
      reference: iRefs.length > 0
        ? (iRefs.map((k) => String(cells[k] ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' ') || null)
        : null,
      amountSen,
      balanceSen: balance,
    });
  }

  if (lines.length === 0) {
    if (openingExplicit != null) {
      const window = hint && cfg.statementMonth ? monthWindow(cfg.statementMonth) : null;
      if (!window) {
        return {
          ok: false,
          reason: `The ${cfg.code} statement carries no transactions — it opens and closes at ${rm(openingExplicit)}.`
            + ' Choose the year and month it is for and upload it again, so that month can be filed as reconciled.',
        };
      }
      return {
        ok: true,
        lines: [],
        periodFrom: window.from,
        periodTo: window.to,
        inSen: 0,
        outSen: 0,
        netSen: 0,
        closingBalanceSen: openingExplicit,
        openingBalanceSen: openingExplicit,
        skippedLines: skipped,
      };
    }
    return {
      ok: false,
      reason: `The ${cfg.code} statement has a heading row but no transactions under it`
        + (skipped > 0 ? ` — ${skipped} row(s) were read and none carried both a date and an amount.` : '.'),
    };
  }

  if (lines.length > 1 && lines[0]!.bookedOn > lines[lines.length - 1]!.bookedOn) lines.reverse();

  const dates = lines.map((l) => l.bookedOn);
  let closingBalanceSen: number | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i]!.balanceSen != null) { closingBalanceSen = lines[i]!.balanceSen; break; }
  }
  let openingBalanceSen: number | null = openingExplicit;
  if (openingBalanceSen == null) {
    const firstAt = lines.findIndex((l) => l.balanceSen != null);
    if (firstAt >= 0) {
      openingBalanceSen = lines[firstAt]!.balanceSen! - lines.slice(0, firstAt + 1).reduce((s, l) => s + l.amountSen, 0);
    }
  }

  return {
    ok: true,
    lines,
    periodFrom: dates[0]!,
    periodTo: dates[dates.length - 1]!,
    inSen,
    outSen,
    netSen: inSen - outSen,
    closingBalanceSen,
    openingBalanceSen,
    skippedLines: skipped,
  };
}

export function movementWords(m: { description: string; reference: string | null }): Set<string> {
  const raw = `${m.description} ${m.reference ?? ''}`.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').trim();
  const tokens: string[] = [];
  for (const t of raw.split(/\s+/).filter(Boolean)) {
    if (t.length === 1 && tokens.length > 0) tokens[tokens.length - 1] += t;
    else tokens.push(t);
  }
  return new Set(tokens);
}

export function movementFingerprint(m: { bookedOn: string; amountSen: number; description: string; reference: string | null }): string {
  return `${m.bookedOn}|${m.amountSen}|${[...movementWords(m)].sort().join(' ')}`;
}
