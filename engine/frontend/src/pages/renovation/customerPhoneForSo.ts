import { normalizePhone, splitE164 } from '../../vendor/shared/phone';

const MIN_NATIONAL_DIGITS = 7;

export function customerPhoneForSo(typed: string): string | null {
  const phone = normalizePhone(typed.replace(/^\+600+/, '+60'));
  return phone && splitE164(phone).national.length >= MIN_NATIONAL_DIGITS ? phone : null;
}
