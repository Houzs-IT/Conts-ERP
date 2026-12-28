import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { fmtDate, fmtDateTime, fmtDateOrDash, fmtTime, fmtDayMonth, fmtDayMonthRange, fmtTimestamp, isoForExport } from './format';

describe('day first, both sides', () => {
  const monthFirst = /^(0[1-9]|1[0-2])[-/](1[3-9]|2\d|3[01])/;
  test('dates, timestamps and the short form read day first', () => {
    expect(fmtDate('2026-11-16')).toBe('16/11/2026');
    expect(fmtDateTime('2026-11-16T14:30')).toBe('16/11/2026 14:30');
    expect(fmtTimestamp('2026-11-16T14:30:05')).toBe('16/11/2026 14:30:05');
    expect(fmtDayMonth('2026-11-16')).toBe('16/11');
    expect(fmtDayMonthRange('2026-11-16', '2026-11-20')).toBe('16/11 - 20/11');
    for (const out of [fmtDate('2026-11-16'), fmtDateTime('2026-11-16T09:00'), fmtDayMonth('2026-11-16')]) {
      expect(out).not.toMatch(monthFirst);
      expect(out).not.toMatch(/^\d{4}/);
    }
  });
  test('formatting its own output is a no-op, and export still gets ISO', () => {
    expect(fmtDate('16/11/2026')).toBe('16/11/2026');
    expect(fmtDate('2026/11/16')).toBe('16/11/2026');
    expect(isoForExport('16/11/2026')).toBe('2026-11-16');
    expect(isoForExport('2026/11/16')).toBe('2026-11-16');
  });
});

describe('fmtDate — DD/MM/YYYY, always', () => {
  test('a date-only column renders day-first', () => {
    expect(fmtDate('2026-08-16')).toBe('16/08/2026');
  });

  test('a date-only value does NOT shift a day in a negative-offset zone', () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'America/Los_Angeles';
      expect(fmtDate('2026-08-16')).toBe('16/08/2026');
      expect(fmtDate('2026-01-01')).toBe('01/01/2026');
      expect(fmtDate('2026-12-31')).toBe('31/12/2026');
    } finally {
      process.env.TZ = before;
    }
  });

  test('an ISO datetime keeps the date half', () => {
    expect(fmtDate('2026-08-16T14:30:00Z')).toBe('16/08/2026');
  });

  test('a zoned instant is shown in Malaysian time, not the viewer time', () => {
    expect(fmtDate('2026-08-16T17:00:00Z')).toBe('17/08/2026');
    expect(fmtDate('2026-08-16T15:59:59Z')).toBe('16/08/2026');
  });

  test('a wall-clock datetime-local value is shown exactly as typed', () => {
    expect(fmtDate('2026-08-16T14:30')).toBe('16/08/2026');
  });

  test('a bare SQL timestamp is read as UTC and shown in Malaysian time', () => {
    expect(fmtDate('2026-08-16 17:30:00')).toBe('17/08/2026');
  });

  test('an already-formatted string is returned unchanged (idempotent)', () => {
    expect(fmtDate('16/08/2026')).toBe('16/08/2026');
    expect(fmtDate(fmtDate('2026-08-16'))).toBe('16/08/2026');
  });

  test('nothing to show renders as a dash, never "Invalid Date"', () => {
    expect(fmtDate(null)).toBe('—');
    expect(fmtDate(undefined)).toBe('—');
    expect(fmtDate('')).toBe('—');
    expect(fmtDate('   ')).toBe('—');
  });

  test('an unparseable value renders as a dash, never "NaN/NaN/NaN"', () => {
    expect(fmtDate('not a date')).toBe('—');
    expect(fmtDate(Number.NaN)).toBe('—');
    expect(fmtDate(new Date('nope'))).toBe('—');
  });

  test('a Date and an epoch number are accepted', () => {
    expect(fmtDate(new Date(Date.UTC(2026, 7, 16, 4, 0, 0)))).toBe('16/08/2026');
    expect(fmtDate(Date.UTC(2026, 7, 16, 4, 0, 0))).toBe('16/08/2026');
  });

  test('no month name ever appears — the owner ruled numeric', () => {
    const samples = ['2026-01-05', '2026-06-30', '2026-07-04T09:00:00Z', '2026-12-25'];
    for (const s of samples) expect(fmtDate(s)).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });

  test('fmtDateOrDash is the same rule under its older name', () => {
    for (const s of ['2026-08-16', '', null, '2026-08-16T17:00:00Z']) {
      expect(fmtDateOrDash(s)).toBe(fmtDate(s));
    }
  });
});

describe('fmtDateTime — the same rule, one export further', () => {
  test('24-hour, no comma, day-first', () => {
    expect(fmtDateTime('2026-08-16T06:30:00Z')).toBe('16/08/2026 14:30');
  });

  test('its date half is byte-identical to fmtDate', () => {
    const samples = ['2026-08-16', '2026-08-16T17:00:00Z', '2026-08-16 17:30:00', '2026-08-16T14:30'];
    for (const s of samples) expect(fmtDateTime(s).slice(0, 10)).toBe(fmtDate(s));
  });

  test('a date-only value gets midnight, not a shifted day', () => {
    expect(fmtDateTime('2026-08-16')).toBe('16/08/2026 00:00');
  });

  test('nothing to show renders as a dash', () => {
    expect(fmtDateTime(null)).toBe('—');
    expect(fmtDateTime('')).toBe('—');
    expect(fmtDateTime('not a date')).toBe('—');
  });

  test('fmtTime is the time half of the same parse', () => {
    expect(fmtTime('2026-08-16T06:30:00Z')).toBe('14:30');
    expect(fmtTime(null)).toBe('—');
  });
});

describe('fmtDayMonth / fmtDayMonthRange — the year dropped, the shape kept', () => {
  test('day first, zero-padded, no year (the date rule with the year trimmed)', () => {
    expect(fmtDayMonth('2026-08-13')).toBe('13/08');
    expect(fmtDayMonth('2026-08-04')).toBe('04/08');
  });

  test('a range renders BOTH ends in full', () => {
    expect(fmtDayMonthRange('2026-08-13', '2026-08-17')).toBe('13/08 - 17/08');
    expect(fmtDayMonthRange('2026-08-30', '2026-09-02')).toBe('30/08 - 02/09');
    expect(fmtDayMonthRange('2026-12-30', '2027-01-02')).toBe('30/12 - 02/01');
  });

  test('one day is one date, not a range against itself', () => {
    expect(fmtDayMonthRange('2026-08-13', '2026-08-13')).toBe('13/08');
    expect(fmtDayMonthRange('2026-08-13', null)).toBe('13/08');
  });

  test('an unreadable end falls back to the start, never "13/08 - —"', () => {
    expect(fmtDayMonthRange('2026-08-13', 'not-a-date')).toBe('13/08');
    expect(fmtDayMonth(null)).toBe('—');
  });

  test('does not shift a date-only value across a timezone', () => {
    const tz = process.env.TZ;
    try {
      process.env.TZ = 'America/Los_Angeles';
      expect(fmtDayMonth('2026-08-16')).toBe('16/08');
    } finally {
      process.env.TZ = tz;
    }
  });
});

describe('the backend copy carries the identical rule', () => {
  const slice = (text: string): string => {
    const start = text.indexOf('/* ── THE ONE DATE RULE');
    const end = text.indexOf('export const fmtDateOrDash');
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    return text.slice(start, text.indexOf('\n', text.indexOf(';', end)));
  };

  test('frontend and backend format.ts hold the same date block', () => {
    const fe = readFileSync(resolve(__dirname, 'format.ts'), 'utf8');
    const be = readFileSync(
      resolve(__dirname, '../../../../backend/src/scm/shared/format.ts'),
      'utf8',
    );
    expect(slice(fe)).toBe(slice(be));
  });
});
