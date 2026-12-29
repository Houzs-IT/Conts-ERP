import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

import { fakeSb } from '../src/scm/lib/fake-postgrest';
import { docMonthTag } from '../src/scm/lib/doc-no';
import { todayKl, yymmOf } from '../src/scm/lib/renovation-db';
import { nextDocNo as nextSoDocNo } from '../src/scm/routes/mfg-sales-orders';
import { nextDocNo as nextCsDocNo } from '../src/scm/routes/consignment-orders';
import { nextSiNumber } from '../src/scm/lib/si-from-do';
import { nextServicePONumber } from '../src/services/assr';
import { yymmFor } from '../src/services/documentRefs';
import { codeMonth } from '../src/services/renovation/create';
import type { Env } from '../src/types';

/* The Worker clock is UTC, eight hours behind Malaysia, so between 00:00 and 08:00 on the 1st `getMonth()` still
   answers the month before. On a machine set to +08 the old code passes the minter cases (getMonth() is local there);
   it fails them under TZ=UTC, as in CI. The source scan below fails it on any machine. */
const MOMENTS = [
  { at: '23:59 on 31 December', iso: '2026-12-31T15:59:00Z', yymm: '2612' },
  { at: '00:00 on 1 January', iso: '2026-12-31T16:00:00Z', yymm: '2701' },
  { at: '07:59 on 1 January', iso: '2026-12-31T23:59:00Z', yymm: '2701' },
  { at: '08:00 on 1 January', iso: '2027-01-01T00:00:00Z', yymm: '2701' },
];

const ctx = { get: (k: string) => (k === 'companyCode' ? 'HOUZS' : undefined) };

afterEach(() => { vi.useRealTimers(); });

describe.each(MOMENTS)('a document made at $at in Malaysia is numbered $yymm', ({ iso, yymm }) => {
  const freeze = () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(iso));
  };

  it('sales order: the number and the counter series', async () => {
    freeze();
    const sb = fakeSb({ mfg_sales_orders: [] });
    expect(await nextSoDocNo(sb, ctx)).toMatch(new RegExp(`SO-${yymm}-001$`));
    expect(sb.rpcCalls.map((r) => String((r.args as { p_series: string }).p_series))).toEqual([expect.stringMatching(new RegExp(`SO-${yymm}$`))]);
  });

  it('consignment order and sales invoice', async () => {
    freeze();
    expect(await nextCsDocNo(fakeSb({ consignment_sales_orders: [] }), ctx)).toMatch(new RegExp(`CS-${yymm}-001$`));
    expect(await nextSiNumber(fakeSb({ sales_invoices: [] }), 'X-')).toBe(`X-SI-${yymm}-001`);
  });

  it('service case purchase order', async () => {
    freeze();
    const DB = { prepare: () => ({ bind: () => ({ first: async () => null }) }) };
    expect(await nextServicePONumber({ DB } as unknown as Env)).toBe(`APO/${yymm}-001`);
  });

  it('every shared month helper agrees (renovation, production, finance, the rest)', () => {
    freeze();
    expect([yymmFor(), docMonthTag(null), yymmOf(todayKl()), codeMonth(new Date())]).toEqual([yymm, yymm, yymm, yymm]);
  });
});

describe('no document number takes its month from the clock of the server', () => {
  const TWO_DIGIT_YEAR = /get(?:UTC)?FullYear\(\)\s*\)\.slice\(\s*-?2\s*\)/;
  const ALLOWED = new Set([
    'src/scm/lib/doc-no.ts', // the journal number: the month of the date handed in
    'src/services/renovation/create.ts', // the project code: already shifted to Malaysia
  ]);
  const root = path.resolve(__dirname, '..');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) return walk(p);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
    });

  it('finds no file under backend/src building it by hand', () => {
    expect(TWO_DIGIT_YEAR.test("`${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}`")).toBe(true);
    const files = walk(path.join(root, 'src'));
    expect(files.length).toBeGreaterThan(100);
    expect(files
      .filter((f) => TWO_DIGIT_YEAR.test(readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f).split(path.sep).join('/'))
      .filter((f) => !ALLOWED.has(f))).toEqual([]);
  }, 60_000);
});
