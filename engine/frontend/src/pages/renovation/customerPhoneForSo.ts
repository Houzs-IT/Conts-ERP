import { normalizePhone, splitE164 } from '../../vendor/shared/phone';

const MIN_NATIONAL_DIGITS = 7;

export function customerPhoneForSo(typed: string): string | null {
  // The phone field keeps a typed trunk 0, so "012 345 6789" arrives as "+600123456789".
  const phone = normalizePhone(typed.replace(/^\+600+/, '+60'));
  return phone && splitE164(phone).national.length >= MIN_NATIONAL_DIGITS ? phone : null;
}
