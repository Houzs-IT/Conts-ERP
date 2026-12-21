/* One company under two names (chew, 21 Dec 2026): the same trip, or the same internet bill, was not asked about because
   one paper named its company in full and the other in short. */
import { describe, expect, test } from 'vitest';
import { sameCompanyAs, sameName } from './same-name';

describe('one company under two names', () => {
  test.each([
    ['LALAMOVE(sofa)', 'Lalamove'],
    ['LALAMOVE（灯）', 'LALAMOVE'],
    ['TNB (Tenaga Nasional Berhad)', 'TENAGA NASIONAL BHD'],
    ['TNB', 'Tenaga Nasional Berhad'],
    ['Unifi (TM Technology Services Sdn Bhd)', 'TM Technology Services Sdn Bhd'],
    ['UNIFI (TELEKOM MALAYSIA BERHAD)', 'Unifi (TM Technology Services Sdn Bhd)'],
    ['TIME (TT dotCom Sdn Bhd)', 'TIME dotCom Bhd'],
    ['CelcomDigi', 'CelcomDigi Mobile Sdn Bhd'],
    ['Perbadanan Pengurusan Residensi Elm', 'MC RESIDENSI ELM'],
    ['KAYU MAJU (PUCHONG) SDN BHD', 'Kayu Maju Sdn. Bhd.'],
    ['KAYU MAJU', 'KAYU MAJU TRADING'],
  ])('%s is %s', (a, b) => {
    expect(sameCompanyAs(['SOMEONE ELSE', a])(b)).toBe(true);
    expect(sameCompanyAs([b])(a)).toBe(true);
  });

  test.each([
    ['TIME', 'OVERTIME TRADING'],
    ['KAYU', 'KAYUMANIS SDN BHD'],
    ['KAYU MAJU', 'KAYU MEWAH'],
    ['Perbadanan Pengurusan Residensi Elm', 'Perbadanan Pengurusan Residensi Oak'],
    ['ABC', 'ABC GARDEN SUPPLY'],
    ['TNB', 'Unifi'],
    ['', 'Lalamove'],
    ['(灯)', 'Lalamove'],
  ])('%s is not %s', (a, b) => expect(sameCompanyAs([a])(b)).toBe(false));

  test('a person goes by the letters of the name alone', () => {
    expect(sameName('Tan Ah-Kow', 'TAN AH KOW')).toBe(true);
    expect(sameName('TAN AH', 'TAN AH KOW')).toBe(false);
  });
});
