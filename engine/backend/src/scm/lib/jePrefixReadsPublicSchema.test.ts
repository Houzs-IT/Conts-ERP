import { describe, expect, it } from 'vitest';

import { fakeSb } from './fake-postgrest';
import { jePrefixForCompany } from './doc-no';
import { postJournal } from '../../acc/engine';

const COMPANIES = [
  { id: 1, code: 'HOUZS', name: 'Houzs Century' },
  { id: 2, code: '2990', name: "2990's Home" },
];

describe('jePrefixForCompany — reads the master where it actually lives', () => {
  it('names the public schema (the SCM client is pinned to scm)', async () => {
    const sb = fakeSb({ companies: COMPANIES });
    await jePrefixForCompany(sb, 1);
    expect(sb.schemaCalls).toContain('public');
  });

  it('HOUZS mints bare, as it always has', async () => {
    const sb = fakeSb({ companies: COMPANIES });
    expect(await jePrefixForCompany(sb, 1)).toBe('');
  });

  it('2990 keeps its own series', async () => {
    const sb = fakeSb({ companies: COMPANIES });
    expect(await jePrefixForCompany(sb, 2)).toBe('2990-');
  });

  it('a null company still short-circuits without a read', async () => {
    const sb = fakeSb({ companies: COMPANIES });
    expect(await jePrefixForCompany(sb, null)).toBe('');
    expect(sb.schemaCalls).toHaveLength(0);
  });
});

describe('postJournal — a prefix failure is a refusal, not a 500', () => {
  const brokenCompanies = () => fakeSb({ companies: COMPANIES, journal_entries: [], journal_entry_lines: [], accounts: [] }, { companies: ['code'] });

  const INPUT = {
    companyId: 1,
    entryDate: '2026-08-23',
    sourceType: 'PI' as const,
    sourceDocNo: 'HC-PI-2608-004',
    narration: 'test',
    lines: [
      { accountCode: '310-0000', debitSen: 120000, creditSen: 0 },
      { accountCode: '400-0000', debitSen: 0, creditSen: 120000 },
    ],
  };

  it('returns je_prefix_failed instead of throwing', async () => {
    const res = await postJournal(brokenCompanies(), INPUT);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.status).toBe('je_prefix_failed');
    expect(res.reason).toMatch(/compan/i);
  });

  it('names the company in the reason, so the log says which one', async () => {
    const res = await postJournal(brokenCompanies(), INPUT);
    if (res.ok) throw new Error('expected a refusal');
    expect(res.reason).toContain('1');
  });
});
