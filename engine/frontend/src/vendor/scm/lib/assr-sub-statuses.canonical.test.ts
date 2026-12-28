import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { ASSR_SUB_STATUSES } from './assr-sub-statuses';
import { ASSR_SUB_STATUSES as FROM_STAGES } from './assr/stages';
import { stripComments } from '../../../auth/sourceScan.testutil';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

describe('one sub-status list for the server and the screens', () => {
  test('backend/src/scm/shared/assr-sub-statuses.ts is byte-identical to this one', () => {
    const norm = (rel: string) => read(rel).replace(/\r\n/g, '\n');
    expect(norm('../backend/src/scm/shared/assr-sub-statuses.ts')).toBe(norm('src/vendor/scm/lib/assr-sub-statuses.ts'));
  });

  test('stages.ts hands the screens this very list, not a copy of it', () => {
    expect(FROM_STAGES).toBe(ASSR_SUB_STATUSES);
    const stages = stripComments(read('src/vendor/scm/lib/assr/stages.ts'));
    expect(stages.includes('"pending_customer_pickup"')).toBe(false);
  });

  test('the desktop sub-status select tells the user when a save is refused', () => {
    const page = stripComments(read('src/pages/ServiceCases.tsx'));
    expect(/onSubChange=\{\(k\) => \{ patch\(\{ sub_status: k \}\)\.catch\(\(e: unknown\) => toast\.error\(/.test(page)).toBe(true);
  });
});
