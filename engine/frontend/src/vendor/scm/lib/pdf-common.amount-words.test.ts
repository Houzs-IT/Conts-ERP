import { describe, expect, it } from 'vitest';
import { amountInWordsMyr } from './pdf-common';

describe('the amount in words on a printed document', () => {
  it('finance, 7 Dec 2026: the sen part reads CENTS, not SEN', () => {
    expect(amountInWordsMyr(3_376_853)).toBe(
      'RINGGIT MALAYSIA THIRTY-THREE THOUSAND SEVEN HUNDRED SIXTY-EIGHT AND CENTS FIFTY-THREE ONLY',
    );
  });
  it('a whole ringgit amount names no cents', () => {
    expect(amountInWordsMyr(70_000)).toBe('RINGGIT MALAYSIA SEVEN HUNDRED ONLY');
  });
});
