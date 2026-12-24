import { describe, expect, test } from 'vitest';
import { procLockActive } from './so-detail-gates';
import { todayMyt } from './dates';

const shift = (days: number): string => {
  const d = new Date(`${todayMyt()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const past = shift(-1);
const future = shift(1);

describe('the Processing Date alone decides the lock', () => {
  test.each(['CONFIRMED', 'READY_TO_SHIP', 'IN_PRODUCTION'])(
    'a %s order past its processing day is locked', (status) => {
      expect(procLockActive({ processing_date: past, status })).toBe(true);
    },
  );

  test('a date with no stamp still locks — it always did', () => {
    expect(procLockActive({ processing_date: past, status: 'CONFIRMED' })).toBe(true);
  });

  test.each(['CONFIRMED', 'READY_TO_SHIP'])(
    'a %s order with no Processing Date is never process-locked', (status) => {
      expect(procLockActive({ processing_date: null, status })).toBe(false);
      expect(procLockActive({ status })).toBe(false);
    },
  );

  test('today is still open; only the day AFTER locks', () => {
    expect(procLockActive({ processing_date: todayMyt(), status: 'CONFIRMED' })).toBe(false);
    expect(procLockActive({ processing_date: future, status: 'CONFIRMED' })).toBe(false);
  });

  test('DRAFT and CANCELLED stay editable past the date', () => {
    expect(procLockActive({ processing_date: past, status: 'DRAFT' })).toBe(false);
    expect(procLockActive({ processing_date: past, status: 'CANCELLED' })).toBe(false);
    expect(procLockActive({ processing_date: past, status: 'cancelled' })).toBe(false);
  });
});

describe('what the deleted proceeded_at marker was protecting', () => {
  test('an empty status answers NOT locked', () => {
    expect(procLockActive({ processing_date: past, status: '' })).toBe(false);
    expect(procLockActive({ processing_date: past, status: null })).toBe(false);
  });

  test('po_locked still wins outright, with or without a date', () => {
    expect(procLockActive({ po_locked: true, status: 'DRAFT' })).toBe(true);
    expect(procLockActive({ po_locked: true, processing_date: null, status: 'CONFIRMED' })).toBe(true);
    expect(procLockActive({ po_locked: true, processing_date: future, status: 'CANCELLED' })).toBe(true);
  });
});

describe('the source carries no second storage', () => {
  const sources = import.meta.glob('./so-detail-gates.ts', {
    query: '?raw', import: 'default', eager: true,
  }) as Record<string, string>;

  test('the gate module was loaded', () => {
    expect(Object.keys(sources)).toHaveLength(1);
    expect(Object.values(sources)[0]!.length).toBeGreaterThan(1000);
  });

  test('no executable line in it names proceeded_at', () => {
    const code = Object.values(sources)[0]!
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    expect(code).toContain('processing_date');
    expect(code).not.toContain('proceeded_at');
  });
});
