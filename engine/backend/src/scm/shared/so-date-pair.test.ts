import { describe, it, expect } from 'vitest';
import {
  SO_DATE_PAIR_REFUSAL,
  soDatePairCascadeColumns,
  soDatePairRefusal,
  soDateDay,
  soDateYmd,
} from './so-processing-date';

describe('soDatePairRefusal — the predicate', () => {
  it('accepts both dates set', () => {
    expect(soDatePairRefusal({
      nextProc: '2026-09-01', nextDeliv: '2026-09-20', origProc: null, origDeliv: null,
    })).toBeNull();
  });

  it('accepts neither date set', () => {
    expect(soDatePairRefusal({
      nextProc: null, nextDeliv: null, origProc: null, origDeliv: null,
    })).toBeNull();
  });

  it('refuses a Processing Date with no Delivery Date', () => {
    expect(soDatePairRefusal({
      nextProc: '2026-09-01', nextDeliv: null, origProc: null, origDeliv: null,
    })).toEqual(SO_DATE_PAIR_REFUSAL);
  });

  it('refuses a Delivery Date with no Processing Date', () => {
    expect(soDatePairRefusal({
      nextProc: null, nextDeliv: '2026-09-20', origProc: null, origDeliv: null,
    })).toEqual(SO_DATE_PAIR_REFUSAL);
  });

  it("refuses clearing one half of a stored pair", () => {
    expect(soDatePairRefusal({
      nextProc: '2026-09-01', nextDeliv: null,
      origProc: '2026-09-01', origDeliv: '2026-09-20',
    })).toEqual(SO_DATE_PAIR_REFUSAL);
  });

  it('grandfathers a stored unpaired pair this save leaves alone', () => {
    expect(soDatePairRefusal({
      nextProc: '2026-09-01', nextDeliv: null,
      origProc: '2026-09-01', origDeliv: null,
    })).toBeNull();
    expect(soDatePairRefusal({
      nextProc: null, nextDeliv: '2026-09-20',
      origProc: null, origDeliv: '2026-09-20',
    })).toBeNull();
  });

  it('does NOT grandfather a move from one unpaired date to another', () => {
    expect(soDatePairRefusal({
      nextProc: '2026-10-05', nextDeliv: null,
      origProc: '2026-09-01', origDeliv: null,
    })).toEqual(SO_DATE_PAIR_REFUSAL);
  });

  it('treats a timestamp and its day as the same stored value', () => {
    expect(soDatePairRefusal({
      nextProc: '2026-09-01', nextDeliv: null,
      origProc: '2026-09-01T00:00:00+00:00', origDeliv: null,
    })).toBeNull();
  });

  it('counts an unparseable but present value as a date', () => {
    expect(soDatePairRefusal({
      nextProc: 'next tuesday', nextDeliv: null, origProc: null, origDeliv: null,
    })).toEqual(SO_DATE_PAIR_REFUSAL);
    expect(soDateYmd('next tuesday')).toBeNull();
  });

  it('treats empty string and whitespace as absent', () => {
    expect(soDatePairRefusal({
      nextProc: '   ', nextDeliv: '', origProc: null, origDeliv: null,
    })).toBeNull();
  });
});

describe('soDatePairCascadeColumns — clearing one clears both', () => {
  it('clears the delivery date when the processing date is cleared', () => {
    expect(soDatePairCascadeColumns({
      procCleared: true, delivInPatch: false, origDeliv: '2026-09-20',
    })).toEqual(['customer_delivery_date']);
  });

  it('does not cascade when the request already names the delivery date', () => {
    expect(soDatePairCascadeColumns({
      procCleared: true, delivInPatch: true, origDeliv: '2026-09-20',
    })).toEqual([]);
  });

  it('does not cascade when there is no stored delivery date to clear', () => {
    expect(soDatePairCascadeColumns({
      procCleared: true, delivInPatch: false, origDeliv: null,
    })).toEqual([]);
  });

  it('never cascades when the processing date is not being cleared', () => {
    expect(soDatePairCascadeColumns({
      procCleared: false, delivInPatch: false, origDeliv: '2026-09-20',
    })).toEqual([]);
  });
});

describe('soDateDay / soDateYmd — a Date object is a day, not "Fri Aug 28"', () => {
  it('reads a Date object as its UTC calendar day', () => {
    const stored = new Date('2026-08-28');
    expect(soDateDay(stored)).toBe('2026-08-28');
    expect(soDateYmd(stored)).toBe('2026-08-28');
  });

  it('compares a stored Date against an amendment string in date order', () => {
    const nextProc = soDateDay(new Date('2026-08-28'));
    const nextDeliv = soDateDay('2026-09-19');
    expect(nextProc > nextDeliv).toBe(false);
    expect(soDatePairRefusal({
      nextProc, nextDeliv, origProc: nextProc, origDeliv: soDateDay(new Date('2026-09-13')),
    })).toBeNull();
  });

  it('keeps the string shapes exactly as before', () => {
    expect(soDateDay('2026-09-01T00:00:00+00:00')).toBe('2026-09-01');
    expect(soDateDay('  2026-09-01 ')).toBe('2026-09-01');
    expect(soDateDay(null)).toBe('');
    expect(soDateDay(undefined)).toBe('');
    expect(soDateDay('')).toBe('');
    expect(soDateDay('next tuesday')).toBe('next tuesd');
    expect(soDateYmd('next tuesday')).toBeNull();
  });

  it('treats an invalid Date as absent', () => {
    expect(soDateDay(new Date('garbage'))).toBe('');
    expect(soDateYmd(new Date('garbage'))).toBeNull();
  });
});
