import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { resolveSelfStaff } from './self-staff';

const read = (rel: string): string => readFileSync(resolve(process.cwd(), rel), 'utf8');

type Row = { id: string; name: string; email: string | null; userId: number | null };

const ROSTER: Row[] = [
  { id: 'staff-it', name: 'IT Admin', email: null, userId: 4 },
  { id: 'staff-amy', name: 'Amy Tan', email: 'amy@houzs.com', userId: 11 },
  { id: 'staff-ben', name: 'Ben Lim', email: null, userId: null },
];

describe('resolveSelfStaff', () => {
  test('user_id wins — the emailless majority is recognised as themselves', () => {
    expect(resolveSelfStaff(ROSTER, { userId: 4, email: null, name: 'Someone Else' }))
      .toBe(ROSTER[0]);
  });

  test('a string user id from the auth payload still matches a numeric staff row', () => {
    expect(resolveSelfStaff(ROSTER, { userId: '11' })).toBe(ROSTER[1]);
  });

  test('user_id beats a DIFFERENT person who happens to share the email', () => {
    expect(resolveSelfStaff(ROSTER, { userId: 4, email: 'amy@houzs.com' })).toBe(ROSTER[0]);
  });

  test('falls back to the bridge staff id, then email, then name', () => {
    expect(resolveSelfStaff(ROSTER, { staffId: 'staff-ben' })).toBe(ROSTER[2]);
    expect(resolveSelfStaff(ROSTER, { email: ' AMY@HOUZS.COM ' })).toBe(ROSTER[1]);
    expect(resolveSelfStaff(ROSTER, { name: 'ben lim' })).toBe(ROSTER[2]);
    expect(resolveSelfStaff(ROSTER, { staffName: 'Ben Lim' })).toBe(ROSTER[2]);
  });

  test('no match is undefined — never a wrong person', () => {
    expect(resolveSelfStaff(ROSTER, { userId: 999, email: 'nobody@houzs.com', name: 'Nobody' }))
      .toBeUndefined();
    expect(resolveSelfStaff([], { userId: 4 })).toBeUndefined();
  });

  test('a staff row with a null user_id is never matched by an absent caller id', () => {
    expect(resolveSelfStaff(ROSTER, { userId: null, email: null, name: null })).toBeUndefined();
  });
});

describe('both New-SO surfaces read this module — no fourth copy', () => {
  const mobileSource = read('src/mobile/MobileNewSO.tsx');



  test('mobile no longer claims to match by an id it never looked at', () => {
    expect(mobileSource).not.toContain('(by id / email / name)');
  });
});
