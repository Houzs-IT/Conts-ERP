import { AsYouType, getCountries, getCountryCallingCode, parsePhoneNumberFromString, type CountryCode, type PhoneNumber } from 'libphonenumber-js/min';

export type { CountryCode };
export const HOME_COUNTRY: CountryCode = 'MY';

export interface ParsedPhone {
  digits: string;
  country: CountryCode | undefined;
  callingCode: string;
  international: string;
  national: string;
  possible: boolean;
  valid: boolean;
}

function groupedNational(n: PhoneNumber) {
  const want = String(n.nationalNumber);
  const fallback = n.formatInternational().slice(n.countryCallingCode.length + 2);
  let s = n.formatNational();
  let digits = s.replace(/\D/g, '').length;
  while (digits > want.length && s) { if (/\d/.test(s[0])) digits--; s = s.slice(1); }
  s = s.replace(/^[^\d(]+/, '').replace(/\((\d+)\)\s*/g, '$1 ').replace(/[()]/g, '').trim();
  return s.replace(/\D/g, '') === want ? s : fallback;
}

const shape = (n: PhoneNumber): ParsedPhone => {
  const national = groupedNational(n);
  return {
    digits: `${n.countryCallingCode}${n.nationalNumber}`,
    country: n.country,
    callingCode: n.countryCallingCode,
    international: `+${n.countryCallingCode} ${national}`,
    national,
    possible: n.isPossible(),
    valid: n.isValid(),
  };
};

const tryParse = (text: string, country?: CountryCode) => {
  try { const n = parsePhoneNumberFromString(text, country); return n ? shape(n) : null; } catch { return null; }
};

export function parsePhone(raw: string | null | undefined, localCountry: CountryCode = HOME_COUNTRY): ParsedPhone | null {
  const text = (raw ?? '').trim();
  const d = text.replace(/\D/g, '');
  if (!d) return null;
  if (text.startsWith('+')) return tryParse(`+${d}`);
  if (d.startsWith('00')) return tryParse(`+${d.slice(2)}`);
  if (d.startsWith('0')) return tryParse(d, localCountry);
  const asIntl = tryParse(`+${d}`), asLocal = tryParse(d, localCountry);
  return [asIntl?.valid && asIntl, asLocal?.valid && asLocal, asIntl?.possible && asIntl, asLocal?.possible && asLocal]
    .find(Boolean) || asIntl || asLocal;
}

export function phoneCountries(): { code: CountryCode; callingCode: string; name: string }[] {
  let names: Intl.DisplayNames | null = null;
  try { names = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { /* old browsers: codes only */ }
  return getCountries().map(code => ({ code, callingCode: getCountryCallingCode(code), name: names?.of(code) ?? code }));
}

export const callingCodeOf = (country: CountryCode) => getCountryCallingCode(country);

export const parseLocal = (digits: string, country: CountryCode) => (digits ? tryParse(digits, country) : null);

export const countryOf = (p: ParsedPhone): CountryCode | undefined => p.country ?? countryForCallingCode(p.callingCode);

export function formatLocalAsTyped(digits: string, country: CountryCode) {
  if (!digits) return '';
  const t = new AsYouType(country);
  const local = t.input(digits);
  const read = t.getNumber();
  if (!read || String(read.nationalNumber).length < digits.length) return local;
  const whole = parseLocal(digits, country);
  if (whole?.possible) return whole.national;
  const cc = callingCodeOf(country);
  const intl = new AsYouType().input(`+${cc}${digits}`);
  return intl.startsWith(`+${cc} `) ? intl.slice(cc.length + 2) : digits;
}

export function readInternationalAsTyped(digits: string): { country: CountryCode; national: string } | null {
  const t = new AsYouType();
  t.input(`+${digits}`);
  const cc = t.getCallingCode();
  if (!cc) return null;
  const country = t.getCountry() ?? countryForCallingCode(cc);
  if (!country) return null;
  return { country, national: digits.slice(cc.length) };
}

export function countryForCallingCode(callingCode: string): CountryCode | undefined {
  const main: Record<string, CountryCode> = { '1': 'US', '7': 'RU', '44': 'GB', '61': 'AU', '47': 'NO', '358': 'FI', '262': 'RE', '590': 'GP', '599': 'CW', '212': 'MA', '290': 'SH' };
  return main[callingCode] ?? getCountries().find(c => getCountryCallingCode(c) === callingCode);
}

export const phoneDigits = (raw: string | null | undefined) => {
  const p = parsePhone(raw);
  if (p?.possible) return p.digits;
  const trimmed = (raw ?? '').trim();
  const d = trimmed.replace(/\D/g, '');
  if (!d) return '';
  return trimmed.startsWith('00') ? d.slice(2) : d;
};

export const phone = (raw: string | null | undefined) => {
  if (!raw) return '';
  const p = parsePhone(raw);
  if (p?.possible) return p.international;
  const d = phoneDigits(raw);
  return d.length < 7 ? raw.trim() : `+${d}`;
};

export const phoneHref = (raw: string | null | undefined) => { const d = phoneDigits(raw); return d ? `tel:+${d}` : ''; };
export const whatsappHref = (raw: string | null | undefined) => { const d = phoneDigits(raw); return d ? `https://wa.me/${d}` : ''; };
