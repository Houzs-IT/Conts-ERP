// Every match_reason the bank code writes must be a word the database's check
// (acc_bank_match_reason) accepts. 2026-11-17: the QR credits that match
// themselves wrote "qr+report" before the check knew it, and production refused
// the first one — "violates check constraint acc_bank_match_reason" — while
// every suite passed, because the fake database does not enforce checks. This
// reads the newest migration that sets the check and the code that writes the
// column, so a new reason cannot ship without its migration. 2026-12-23: the
// Booking.com payouts and the receipts a bank line confirms wrote theirs from
// files this did not read, so it now also finds every file that writes a match.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

const MIGRATIONS = new URL('../../../migrations-pg/', import.meta.url); // The Conts' migrations live at the repo root
const SRC = new URL('../src/', import.meta.url);
/* Who writes a match, and where in the file its reasons stand. */
const WRITERS: Record<string, RegExp> = {
  'scm/routes/accounting-bank.ts': /match_reason:\s*([^,}\n]+)/g,
  'conts/booking-com-payouts.ts': /match_reason:\s*([^,}\n]+)/g,
  'conts/owner-bank-lines.ts': /match_reason:\s*([^,}\n]+)/g,
  /* The caller says the reason: read off the parameter's type and the calls. */
  'acc/bank-receipt-match.ts': /\breason:\s*('[^,}\n]+)/g,
};

const allowedReasons = (): string[] => {
  const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort();
  const setting = files.filter((f) => /ADD CONSTRAINT acc_bank_match_reason/i.test(readFileSync(new URL(f, MIGRATIONS), 'utf8')));
  const latest = setting.at(-1);
  if (!latest) throw new Error('no migration sets acc_bank_match_reason');
  const body = readFileSync(new URL(latest, MIGRATIONS), 'utf8').split(/ADD CONSTRAINT acc_bank_match_reason/i).at(-1)!;
  const check = body.slice(0, body.indexOf(';'));
  return [...check.matchAll(/'([^']+)'/g)].map((m) => m[1]!);
};

const writtenReasons = (): string[] => {
  const out = new Set<string>();
  for (const [file, said] of Object.entries(WRITERS)) {
    for (const m of readFileSync(new URL(file, SRC), 'utf8').matchAll(said)) {
      for (const q of m[1]!.matchAll(/'([^']+)'/g)) out.add(q[1]!);
    }
  }
  return [...out].sort();
};

describe("the bank's match reasons and the database's check", () => {
  test('every reason the code writes is one the check accepts', () => {
    const allowed = allowedReasons();
    const written = writtenReasons();
    expect(written).toEqual(expect.arrayContaining(['manual', 'amount+name', 'amount+document', 'qr+report', 'booking.com', 'receipt', 'receipt+name', 'owners']));
    expect(written.filter((r) => !allowed.includes(r))).toEqual([]);
  });

  test('every file that writes a match is read here', () => {
    const writes = /from\('acc_bank_statement_matches'\)\s*\.(?:insert|upsert)\(/;
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/'))
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && writes.test(readFileSync(new URL(f, SRC), 'utf8')));
    expect(files.sort()).toEqual(Object.keys(WRITERS).sort());
  });
});
