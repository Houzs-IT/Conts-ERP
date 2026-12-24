import type { BankLine, BankParseResult } from './bank-parse';

export type PdfCell = { x: number; t: string };
export type PdfLine = { y: number; cells: PdfCell[] };
export type PdfPage = { lines: PdfLine[] };
export type PdfStatement = { kind: typeof PDF_TEXT_KIND; pages: PdfPage[] };

export const PDF_TEXT_KIND = 'houzs-pdf-text/1';

export function readPdfContent(content: string): PdfStatement | null {
  let parsed: unknown;
  try { parsed = JSON.parse(content); } catch { return null; }
  if (!parsed || typeof parsed !== 'object') return null;
  const o = parsed as { kind?: unknown; pages?: unknown };
  if (o.kind !== PDF_TEXT_KIND || !Array.isArray(o.pages)) return null;
  const pages: PdfPage[] = [];
  for (const pg of o.pages as unknown[]) {
    if (!pg || typeof pg !== 'object' || !Array.isArray((pg as { lines?: unknown }).lines)) return null;
    const lines: PdfLine[] = [];
    for (const ln of (pg as { lines: unknown[] }).lines) {
      if (!ln || typeof ln !== 'object') return null;
      const l = ln as { y?: unknown; cells?: unknown };
      if (typeof l.y !== 'number' || !Array.isArray(l.cells)) return null;
      const cells: PdfCell[] = [];
      for (const c of l.cells as unknown[]) {
        const cell = c as { x?: unknown; t?: unknown } | null;
        if (!cell || typeof cell.x !== 'number' || typeof cell.t !== 'string') return null;
        cells.push({ x: cell.x, t: cell.t });
      }
      lines.push({ y: l.y, cells: [...cells].sort((a, b) => a.x - b.x) });
    }
    pages.push({ lines: [...lines].sort((a, b) => b.y - a.y) });
  }
  return { kind: PDF_TEXT_KIND, pages };
}

export const pdfDigits = (pdf: PdfStatement): string =>
  pdf.pages.map((p) => p.lines.map((l) => l.cells.map((c) => c.t).join(' ')).join(' ')).join(' ').replace(/\D/g, '');

export const PDF_LAYOUTS: ReadonlySet<string> = new Set(['MBB']);

const rm = (sen: number) =>
  `RM ${(sen / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const senOf = (raw: string): number | null => {
  const s = raw.replace(/,/g, '').trim();
  if (!/^\d*\.\d{2}$/.test(s)) return null;
  const n = Math.round(Number(s) * 100);
  return Number.isSafeInteger(n) ? n : null;
};

const pad = (n: number) => String(n).padStart(2, '0');

export function parsePdfStatement(p: { bankCode: string; pdf: PdfStatement; statementMonth: string | null }): BankParseResult {
  const bank = p.bankCode.trim().toUpperCase();
  if (bank === 'MBB') return parseMaybank(p.pdf, p.statementMonth);
  return {
    ok: false,
    reason: `No statement-PDF layout is set up for ${bank} yet — upload its CSV export instead.`,
  };
}

const MBB = {
  dateMaxX: 70,
  descFromX: 90,
  descToX: 320,
  balanceFromX: 400,
};

const DATE_DDMM = /^(\d{2})\/(\d{2})$/;
const DATE_DDMMYY = /^(\d{2})\/(\d{2})\/(\d{2})$/;
const SIGNED_MONEY = /^((?:\d[\d,]*)?\.\d{2})([+-])$/;
const MONEY = /^(?:\d[\d,]*)?\.\d{2}$/;

function parseMaybank(pdf: PdfStatement, statementMonth: string | null): BankParseResult {
  let year: number | null = null;
  let month: number | null = null;
  for (const page of pdf.pages) {
    for (const line of page.lines) {
      const hit = line.cells.map((c) => DATE_DDMMYY.exec(c.t)).find(Boolean);
      if (hit) { year = 2000 + Number(hit[3]); month = Number(hit[2]); break; }
    }
    if (year != null) break;
  }
  if (year == null || month == null) {
    const m = /^(\d{4})-(\d{2})$/.exec(statementMonth ?? '');
    if (m) { year = Number(m[1]); month = Number(m[2]); }
  }
  if (year == null || month == null) {
    return { ok: false, reason: 'This PDF prints no statement date, and no year and month was named. Choose the year and month it is for.' };
  }
  const yearOf = (rowMonth: number): number => (rowMonth > month! + 6 ? year! - 1 : year!);

  const lines: BankLine[] = [];
  let openingBalanceSen: number | null = null;
  let closingBalanceSen: number | null = null;
  let ended = false;
  let current: BankLine | null = null;
  let skipped = 0;

  for (const page of pdf.pages) {
    if (ended) break;
    let inTable = false;
    for (const line of page.lines) {
      const texts = line.cells.map((c) => c.t.trim());
      const joined = texts.join(' ');
      const balanceCell = [...line.cells].reverse().find((c) => c.x >= MBB.balanceFromX && MONEY.test(c.t.trim()));
      if (/ENTRY DATE/.test(joined) || (/BEGINNING BALANCE/.test(joined) && balanceCell)) inTable = true;
      if (!inTable) continue;
      if (/BEGINNING BALANCE/.test(joined) && balanceCell) {
        openingBalanceSen = senOf(balanceCell.t);
        continue;
      }
      if (/ENDING BALANCE\s*:/.test(joined) && balanceCell) {
        closingBalanceSen = senOf(balanceCell.t);
        ended = true;
        break;
      }
      const first = line.cells[0];
      const dateHit = first && first.x < MBB.dateMaxX ? DATE_DDMM.exec(first.t.trim()) : null;
      const amountCell = line.cells.find((c) => c.x >= MBB.descToX && SIGNED_MONEY.test(c.t.trim()));
      const descCells = line.cells.filter((c) => c.x >= MBB.descFromX && c.x < MBB.descToX && c !== amountCell && c !== balanceCell);
      const description = descCells.map((c) => c.t.trim()).filter(Boolean).join(' ').replace(/\s+\*$/, '').trim();

      if (dateHit && amountCell) {
        const m = SIGNED_MONEY.exec(amountCell.t.trim())!;
        const magnitude = senOf(m[1]!);
        if (magnitude == null) return { ok: false, reason: `Line ${lines.length + 1}: "${amountCell.t}" is not an amount.` };
        const dd = Number(dateHit[1]);
        const mm = Number(dateHit[2]);
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return { ok: false, reason: `Line ${lines.length + 1}: "${first!.t}" is not a day.` };
        if (magnitude === 0) { skipped += 1; current = null; continue; }
        current = {
          lineNo: lines.length + 1,
          bookedOn: `${yearOf(mm)}-${pad(mm)}-${pad(dd)}`,
          description,
          reference: null,
          amountSen: m[2] === '-' ? -magnitude : magnitude,
          balanceSen: balanceCell ? senOf(balanceCell.t) : null,
        };
        lines.push(current);
        continue;
      }
      if (!dateHit && !amountCell && !balanceCell && description && current
        && line.cells.every((c) => c.x >= MBB.descFromX && c.x < MBB.descToX)) {
        current.description = `${current.description} ${description}`.trim();
      }
    }
  }

  if (lines.length === 0 && openingBalanceSen == null && closingBalanceSen == null) {
    return { ok: false, reason: 'No transaction rows, and no beginning or ending balance, were found on this PDF — is it a Maybank account statement?' };
  }

  /* THE CHECK. The rows must walk from the balance the statement opened at
     to the balance it closed at; where they do not, a row was misread (or a
     page was missing) and the file is refused rather than trusted. */
  const netSen = lines.reduce((s, l) => s + l.amountSen, 0);
  if (openingBalanceSen != null && closingBalanceSen != null && openingBalanceSen + netSen !== closingBalanceSen) {
    return {
      ok: false,
      reason: `The rows read do not walk from the beginning balance ${rm(openingBalanceSen)} to the ending balance ${rm(closingBalanceSen)}`
        + ` — they come to ${rm(openingBalanceSen + netSen)}. A row was misread or a page is missing; the file was not loaded.`,
    };
  }

  const ordered = [...lines].sort((a, b) => a.bookedOn.localeCompare(b.bookedOn) || a.lineNo - b.lineNo)
    .map((l, i) => ({ ...l, lineNo: i + 1 }));
  const inSen = ordered.filter((l) => l.amountSen > 0).reduce((s, l) => s + l.amountSen, 0);
  const outSen = ordered.filter((l) => l.amountSen < 0).reduce((s, l) => s - l.amountSen, 0);
  const monthFrom = `${year}-${pad(month)}-01`;
  const monthTo = `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;
  return {
    ok: true,
    lines: ordered,
    periodFrom: ordered[0]?.bookedOn ?? monthFrom,
    periodTo: ordered[ordered.length - 1]?.bookedOn ?? monthTo,
    inSen,
    outSen,
    netSen,
    closingBalanceSen,
    openingBalanceSen,
    skippedLines: skipped,
  };
}
