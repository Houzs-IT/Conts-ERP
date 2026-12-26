/* Reason codes never reach the screen (experience lift, card W-C): every refusal the server can answer when it does
 * not book a purchase invoice has a sentence, read here from the server's own union so a new code cannot slip by. */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEDGER_SKIP_SENTENCE, ledgerSkipSentence } from './ledger-skip-words';

const ACCOUNTING = join(dirname(fileURLToPath(import.meta.url)), '../../../../../backend/src/scm/routes/accounting.ts');

/** The failure codes of PostPiResult, as the server declares them. */
const serverCodes = (): string[] => {
  const src = readFileSync(ACCOUNTING, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const union = /\{\s*ok:\s*false;\s*status:\s*([^;]+);\s*reason\?:\s*string\s*\}/.exec(src);
  if (!union) throw new Error('PostPiResult failure union not found in accounting.ts');
  return [...union[1]!.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]!);
};

describe('ledger refusals read as sentences', () => {
  it('every failure code the server declares has a sentence', () => {
    const codes = serverCodes();
    expect(codes.length).toBeGreaterThan(5);
    expect(codes.filter((c) => !(c in LEDGER_SKIP_SENTENCE))).toEqual([]);
  });

  it('no sentence carries a code, and an unknown code still reads as a sentence', () => {
    for (const s of Object.values(LEDGER_SKIP_SENTENCE)) expect(s).not.toMatch(/[a-z]+_[a-z]+/);
    expect(ledgerSkipSentence('something_new')).toMatch(/^Nothing was posted/);
    expect(ledgerSkipSentence(null)).toMatch(/^Nothing was posted/);
  });

  it('says what to do for a RM 0.00 invoice, and keeps a reason that is a sentence', () => {
    expect(ledgerSkipSentence('zero_total')).toBe('This invoice is RM 0.00, so nothing was posted to the accounts. Enter the unit price and it will post.');
    expect(ledgerSkipSentence('group_unbound', 'Item group BUILTIN has no account')).toContain('(Item group BUILTIN has no account.)');
    expect(ledgerSkipSentence('post_failed', 'no_ap_account')).not.toContain('no_ap_account');
  });
});
