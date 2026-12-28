/* The chart of accounts names each company's column by the company (card W-F, 26 Dec 2026; W6-29 found the column
   headed "HOUZS", the code that is The Conts). */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { companyLabel } from './ChartOfAccounts';

describe('a company column says the company', () => {
  it('names the two companies the engine knows, and keeps any other code as it is', () => {
    expect(companyLabel('HOUZS')).toBe('The Conts');
    expect(companyLabel('2990')).toBe("2990's Home");
    expect(companyLabel('ZZTEST')).toBe('ZZTEST');
  });

  it('the column header, the new account ticks and the untick question all use the label', () => {
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'ChartOfAccounts.tsx'), 'utf8');
    expect(src).not.toMatch(/>\{co\.code\}<|\{co\.code\}\s*<\/label>|\?\.code \?\? companyId\}/);
    expect(src.match(/companyLabel\(/g)?.length).toBeGreaterThanOrEqual(3);
  });
});
