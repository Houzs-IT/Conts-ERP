import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { statusLabel } from '../../vendor/scm/lib/status-pill';
import { statusFor as soStatusFor } from './so-list-status';

const CONFIRM_RUNG: ReadonlyArray<readonly [docType: 'so' | 'po' | 'grn' | 'pi' | 'si', stored: string]> = [
  ['so', 'CONFIRMED'],
  ['po', 'SUBMITTED'],
  ['grn', 'POSTED'],
  ['pi', 'POSTED'],
  ['si', 'SENT'],
];

describe('the stored values are untouched', () => {
  it('each document still stores its own name for the rung — four different ones', () => {
    expect([...new Set(CONFIRM_RUNG.map(([, stored]) => stored))].sort())
      .toEqual(['CONFIRMED', 'POSTED', 'SENT', 'SUBMITTED']);
  });
});

describe('the word on screen', () => {
  for (const [docType, stored] of CONFIRM_RUNG) {
    it(`${docType}: ${stored} reads "Submitted"`, () => {
      expect(statusLabel(docType, stored)).toBe('Submitted');
    });
  }

  it('the sales-order LIST agrees with the pill, which is where the two used to differ', () => {
    expect(soStatusFor('confirmed').label).toBe('Submitted');
  });

  it('the delivery order is untouched — its own vocabulary, by the same ruling', () => {
    expect(statusLabel('do', 'LOADED')).toBe('Confirmed');
    expect(statusLabel('do', 'DISPATCHED')).toBe('Loaded');
  });

  it('documents the owner did NOT name keep their word', () => {
    expect(statusLabel('pr', 'POSTED')).toBe('Confirmed');
    expect(statusLabel('stockTake', 'POSTED')).toBe('Confirmed');
    expect(statusLabel('stockTransfer', 'POSTED')).toBe('Confirmed');
  });
});

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function productionSources(dir = SRC): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return productionSources(path);
    if (!/\.tsx?$/.test(entry) || /\.test\.tsx?$/.test(entry)) return [];
    return [path];
  });
}

const NOT_IN_SCOPE = new Set([
  'pages/scm-v2/do-list-status.ts',
  'pages/scm-v2/DeliveryOrderDetailV2.tsx',
  'pages/scm-v2/MfgDeliveryOrdersListV2.tsx',
  'vendor/scm/lib/packing-list-model.ts',
  'pages/scm-v2/ConsignmentNotes.tsx',
  'pages/scm-v2/ConsignmentOrders.tsx',
  'pages/scm-v2/PurchaseConsignmentReturns.tsx',
  'pages/scm-v2/PurchaseReturnDetailV2.tsx',
  'pages/scm-v2/PurchaseReturnsListV2.tsx',
  'pages/scm-v2/StockTakesListV2.tsx',
  'pages/scm-v2/StockTransfersListV2.tsx',
  'vendor/scm/lib/pms-project-status.ts',
  'mobile/MobilePMS.tsx',
  'pages/announcements/InboxView.tsx',
  'vendor/scm/lib/status-pill.ts',
  'mobile/MobileModuleList.tsx',
]);

describe('no surface still calls the five documents\' confirm rung "Confirmed"', () => {
  it('no line names one of the five stored values beside a "Confirmed" label', () => {
    const offenders = productionSources().flatMap((path) => {
      const rel = relative(SRC, path).replaceAll('\\', '/');
      if (NOT_IN_SCOPE.has(rel)) return [];
      const source = readFileSync(path, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      return source
        .split('\n')
        .map((line, i) => [line, i + 1] as const)
        .filter(([line]) => /\b(CONFIRMED|SUBMITTED|POSTED|SENT|confirmed|posted|issued)\b/.test(line)
          && /['"`]Confirmed['"`]/.test(line))
        .map(([line, n]) => `${rel}:${n}: ${line.trim()}`);
    });

    expect(offenders).toEqual([]);
  });

  it('the scan reads real files, so an empty result is not a dead walk', () => {
    const files = productionSources();
    expect(files.length).toBeGreaterThan(400);
    expect(files.some((p) => p.endsWith('status-pill.ts'))).toBe(true);
  });

  it('every NOT_IN_SCOPE entry still exists, so the list cannot rot into a blanket waiver', () => {
    const present = new Set(productionSources().map((p) => relative(SRC, p).replaceAll('\\', '/')));
    expect([...NOT_IN_SCOPE].filter((p) => !present.has(p))).toEqual([]);
  });
});
