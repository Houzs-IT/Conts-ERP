import { describe, expect, it } from 'vitest';
import { cancelVoucherAsk } from './cancelVoucherAsk';

const ask = (status: string, over: Partial<Parameters<typeof cancelVoucherAsk>[0]> = {}) => cancelVoucherAsk({ pv_number: 'TC-HPV-2612-900', status, total_sen: 113000, currency: 'MYR', ...over });

describe('cancelling a payment voucher', () => {
  it('a posted one: says how much, and that the money does not come back', () => {
    const q = ask('POSTED');
    expect(q.title).toBe('Cancel voucher TC-HPV-2612-900?');
    expect(q.body).toMatch(/goes back to unpaid/);
    expect(q.body).toMatch(/if the bank has already paid the RM\s?1,130\.00, enter that payment again and pay only what is still owed/);
    expect(q.danger).toBe(true);
  });
  it('a foreign one names its own currency', () => {
    expect(ask('POSTED', { currency: 'USD' }).body).not.toMatch(/RM/);
  });
  it('one never posted changes nothing in the books, so it has no such warning', () => {
    expect(ask('DRAFT').body).toBe('Nothing was posted for it, so the books do not change.');
  });
});
