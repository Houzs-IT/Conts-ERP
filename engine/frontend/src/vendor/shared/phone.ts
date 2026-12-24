const onlyDigits = (s: string): string => s.replace(/\D+/g, '');

export function normalizePhone(raw: string | null | undefined): string | null {
  if (raw == null) return null;
  const hadPlus = String(raw).trim().startsWith('+');
  const digits = onlyDigits(String(raw));
  if (digits.length === 0) return null;

  let normalized: string;
  if (hadPlus) {
    normalized = digits;
  } else if (digits.startsWith('60')) {
    normalized = digits;
  } else if (digits.startsWith('0')) {
    normalized = '60' + digits.slice(1);
  } else if (digits.length >= 8) {
    normalized = '60' + digits;
  } else {
    return null;
  }

  if (normalized.length < 7) return null;

  return '+' + normalized;
}

export function formatPhone(stored: string | null | undefined): string {
  if (stored == null) return '';
  const raw = String(stored).trim();
  if (raw === '') return '';

  const digits = onlyDigits(raw);
  if (digits.length === 0) return raw;

  if (!digits.startsWith('60')) return formatInternational(raw, digits);

  const local = digits.slice(2);

  if (local.startsWith('1')) {
    if (local.length === 10) {
      const prefix = local.slice(0, 2);
      const mid = local.slice(2, 6);
      const tail = local.slice(6);
      return `+60 ${prefix}-${mid} ${tail}`;
    }
    if (local.length === 9) {
      const prefix = local.slice(0, 2);
      const mid = local.slice(2, 5);
      const tail = local.slice(5);
      return `+60 ${prefix}-${mid} ${tail}`;
    }
    return raw;
  }

  if (local.length === 9) {
    const state = local.slice(0, 1);
    const mid = local.slice(1, 5);
    const tail = local.slice(5);
    return `+60 ${state}-${mid} ${tail}`;
  }
  if (local.length === 8) {
    const state = local.slice(0, 1);
    const mid = local.slice(1, 4);
    const tail = local.slice(4);
    return `+60 ${state}-${mid} ${tail}`;
  }

  return raw;
}


export type CountryDial = { iso: string; name: string; dial: string; flag: string };

export const COUNTRY_DIAL_CODES: CountryDial[] = [
  { iso: 'MY', name: 'Malaysia',        dial: '60',  flag: '🇲🇾' },
  { iso: 'SG', name: 'Singapore',       dial: '65',  flag: '🇸🇬' },
  { iso: 'ID', name: 'Indonesia',       dial: '62',  flag: '🇮🇩' },
  { iso: 'TH', name: 'Thailand',        dial: '66',  flag: '🇹🇭' },
  { iso: 'BN', name: 'Brunei',          dial: '673', flag: '🇧🇳' },
  { iso: 'VN', name: 'Vietnam',         dial: '84',  flag: '🇻🇳' },
  { iso: 'PH', name: 'Philippines',     dial: '63',  flag: '🇵🇭' },
  { iso: 'KH', name: 'Cambodia',        dial: '855', flag: '🇰🇭' },
  { iso: 'MM', name: 'Myanmar',         dial: '95',  flag: '🇲🇲' },
  { iso: 'LA', name: 'Laos',            dial: '856', flag: '🇱🇦' },
  { iso: 'CN', name: 'China',           dial: '86',  flag: '🇨🇳' },
  { iso: 'HK', name: 'Hong Kong',       dial: '852', flag: '🇭🇰' },
  { iso: 'TW', name: 'Taiwan',          dial: '886', flag: '🇹🇼' },
  { iso: 'IN', name: 'India',           dial: '91',  flag: '🇮🇳' },
  { iso: 'BD', name: 'Bangladesh',      dial: '880', flag: '🇧🇩' },
  { iso: 'PK', name: 'Pakistan',        dial: '92',  flag: '🇵🇰' },
  { iso: 'LK', name: 'Sri Lanka',       dial: '94',  flag: '🇱🇰' },
  { iso: 'AU', name: 'Australia',       dial: '61',  flag: '🇦🇺' },
  { iso: 'NZ', name: 'New Zealand',     dial: '64',  flag: '🇳🇿' },
  { iso: 'JP', name: 'Japan',           dial: '81',  flag: '🇯🇵' },
  { iso: 'KR', name: 'South Korea',     dial: '82',  flag: '🇰🇷' },
  { iso: 'AE', name: 'UAE',             dial: '971', flag: '🇦🇪' },
  { iso: 'SA', name: 'Saudi Arabia',    dial: '966', flag: '🇸🇦' },
  { iso: 'GB', name: 'United Kingdom',  dial: '44',  flag: '🇬🇧' },
  { iso: 'US', name: 'USA / Canada',    dial: '1',   flag: '🇺🇸' },
];

export const DEFAULT_DIAL = '60';

const DIALS_BY_LEN = [...COUNTRY_DIAL_CODES].sort((a, b) => b.dial.length - a.dial.length);

export function splitE164(stored: string | null | undefined): { dial: string; national: string } {
  const raw = String(stored ?? '');
  const digits = onlyDigits(raw);
  if (digits.length === 0) return { dial: DEFAULT_DIAL, national: '' };
  if (raw.trim().startsWith('+')) {
    for (const c of DIALS_BY_LEN) {
      if (digits.startsWith(c.dial)) return { dial: c.dial, national: digits.slice(c.dial.length) };
    }
  } else if (digits.startsWith('60')) {
    return { dial: DEFAULT_DIAL, national: digits.slice(2) };
  }
  return { dial: DEFAULT_DIAL, national: digits.replace(/^0+/, '') };
}

export function combineE164(dial: string, national: string): string {
  const raw = onlyDigits(String(national ?? ''));
  if (raw === '') return '';
  const d = onlyDigits(String(dial ?? '')) || DEFAULT_DIAL;
  const n = raw.startsWith(d) ? raw.slice(d.length) : raw;
  return `+${d}${n}`;
}

export function isValidMalaysianPhone(stored: string | null | undefined): boolean {
  if (stored == null) return false;
  const digits = onlyDigits(String(stored));
  if (digits.length < 11 || digits.length > 12) return false;
  if (!digits.startsWith('60')) return false;
  const local = digits.slice(2);
  if (!local.startsWith('1')) return false;
  return local.length === 9 || local.length === 10;
}

export function canonicalizeSinglePhone(raw: string | null | undefined): string {
  const trimmed = String(raw ?? '').trim();
  if (trimmed === '') return '';
  if (/[/,;&]|\bext\.?\b|\bx\d/i.test(trimmed)) return trimmed;
  const digits = trimmed.replace(/\D+/g, '');
  if (digits.length < 7 || digits.length > 15) return trimmed;
  return normalizePhone(trimmed) ?? trimmed;
}

function formatInternational(raw: string, digits: string): string {
  const country = DIALS_BY_LEN.find((c) => digits.startsWith(c.dial));
  if (!country) return raw;
  const national = digits.slice(country.dial.length);
  if (national.length < 6) return raw;

  const groups: string[] = [];
  const push = (...sizes: number[]) => {
    let i = 0;
    for (const n of sizes) { groups.push(national.slice(i, i + n)); i += n; }
  };
  if (national.length === 8) push(4, 4);
  else if (national.length === 9) push(3, 3, 3);
  else if (national.length === 10) push(3, 3, 4);
  else if (national.length === 11) push(3, 4, 4);
  else {
    let rest = national;
    const tail: string[] = [];
    while (rest.length > 4) { tail.unshift(rest.slice(-4)); rest = rest.slice(0, -4); }
    groups.push(rest, ...tail);
  }
  return `+${country.dial} ${groups.join(' ')}`;
}
