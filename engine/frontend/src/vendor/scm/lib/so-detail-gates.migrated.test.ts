import { describe, expect, test } from 'vitest';
import {
  migratedReadonly,
  migratedReadonlyReason,
  MIGRATED_READONLY_FALLBACK,
  isLocked,
} from './so-detail-gates';

import rawDetail from '../../../pages/scm-v2/SalesOrderDetail.tsx?raw';
import rawMobileDetail from '../../../mobile/MobileSODetail.tsx?raw';
import rawMobileNewSo from '../../../mobile/MobileNewSO.tsx?raw';
import rawRowMenus from '../../../pages/scm-v2/row-menus.ts?raw';
import rawAuthedFetch from './authed-fetch.ts?raw';
import { humanApiError } from './authed-fetch';

describe('migratedReadonly', () => {
  test('true only when the SERVER said so', () => {
    expect(migratedReadonly({ migrated_readonly: true })).toBe(true);
    expect(migratedReadonly({ migrated_readonly: false })).toBe(false);
  });

  test('absent / null / undefined header reads as NOT locked', () => {
    expect(migratedReadonly({})).toBe(false);
    expect(migratedReadonly({ migrated_readonly: null })).toBe(false);
    expect(migratedReadonly(null)).toBe(false);
    expect(migratedReadonly(undefined)).toBe(false);
  });

  test('a truthy non-true value is not a lock', () => {
    expect(migratedReadonly({ migrated_readonly: 1 as unknown as boolean })).toBe(false);
  });
});

describe('migratedReadonlyReason', () => {
  test('the server sentence wins', () => {
    expect(migratedReadonlyReason({ migrated_readonly: true, migrated_readonly_reason: 'Ask Nick.' }))
      .toBe('Ask Nick.');
  });

  test('never empty — a gate with no sentence is "the button does nothing"', () => {
    expect(migratedReadonlyReason({ migrated_readonly: true })).toBe(MIGRATED_READONLY_FALLBACK);
    expect(migratedReadonlyReason({ migrated_readonly: true, migrated_readonly_reason: '  ' }))
      .toBe(MIGRATED_READONLY_FALLBACK);
    expect(migratedReadonlyReason(null)).toBe(MIGRATED_READONLY_FALLBACK);
  });
});

describe('it is NOT part of isLocked', () => {
  test('isLocked knows nothing about migrated', () => {
    expect(isLocked('CONFIRMED', false, false)).toBe(false);
    expect(isLocked('CONFIRMED', false, true)).toBe(false);
  });
});

describe('every SO write surface consults the gate', () => {
  const surfaces: ReadonlyArray<readonly [string, string]> = [
    ['SalesOrderDetail (the one desktop page)', rawDetail],
    ['MobileSODetail (mobile read page)', rawMobileDetail],
    ['MobileNewSO (mobile editor)', rawMobileNewSo],
  ];

  test.each(surfaces)('%s imports the shared predicate', (_name, src) => {
    expect(src).toContain('migratedReadonly as soMigratedReadonly');
  });

  test.each(surfaces)('%s actually uses it in a gate', (_name, src) => {
    expect(src).toMatch(/migratedLocked/);
  });

  test.each(surfaces)('%s shows the reason, not just a disabled control', (_name, src) => {
    expect(src).toMatch(/MigratedReadonlyBanner|soMigratedReadonlyReason|soMigratedReason/);
  });

  test('the SO row menu drops its write entries on a migrated row', () => {
    expect(rawRowMenus).toContain('r.migrated_readonly === true');
  });

  test('the refusal code has a curated operator sentence', () => {
    expect(rawAuthedFetch).toContain('so_migrated_readonly:');
  });

  test('a PER-DOCUMENT reason wins over the curated class sentence', () => {
    const said = humanApiError(409, JSON.stringify({
      error: 'so_migrated_readonly',
      reason: 'HC-SO-010789 still differs from the AutoCount book on: document total. '
        + 'It opens by itself once that is corrected. Ask IT if it must change today.',
      message: 'HC-SO-010789 still differs from the AutoCount book on: document total. '
        + 'It opens by itself once that is corrected. Ask IT if it must change today.',
      docNo: 'HC-SO-010789',
    }));
    expect(said).toContain('HC-SO-010789');
    expect(said).toContain('document total');
  });

  test('the curated sentence is still the fallback when the server says nothing', () => {
    const said = humanApiError(409, JSON.stringify({ error: 'so_migrated_readonly' }));
    expect(said).toContain('AutoCount');
    expect(said).not.toMatch(/refresh and check/i);
  });

  test('the desktop page gates the header bar, not only Edit', () => {
    expect(rawDetail).toContain('const canOfferPayEdit  = !migratedLocked && ');
    expect(rawDetail).toContain('{canOfferPayEdit && (');
    const cancelBtn = rawDetail.slice(rawDetail.indexOf('onClick={handleCancelSo}'));
    expect(cancelBtn.slice(0, 200)).toContain('disabled={migratedLocked || updateStatus.isPending || isCancelPending}');
  });
});
