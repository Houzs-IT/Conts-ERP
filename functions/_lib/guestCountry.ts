import { COUNTRIES, CALLING_CODE_COUNTRY } from '../../src/lib/countries';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const KNOWN = new Set(COUNTRIES.map(c => c[0]));
const byLength = (n: number) => Object.entries(CALLING_CODE_COUNTRY).filter(([c]) => c.length === n);

function phoneCountrySql(phone: string) {
  const raw = `btrim(COALESCE(${phone}, ''))`;
  const d = `regexp_replace(${raw}, '[^0-9]', '', 'g')`;
  const n = `(CASE WHEN ${raw} NOT LIKE '+%' AND ${d} LIKE '00%' THEN substr(${d}, 3) ELSE ${d} END)`;
  const level = (len: number, rest: string) => `CASE left(${n}, ${len}) ${byLength(len).map(([c, iso]) => `WHEN ${q(c)} THEN ${q(iso)}`).join(' ')} ELSE ${rest} END`;
  return `CASE WHEN ${d} = '' THEN NULL
    WHEN ${raw} NOT LIKE '+%' AND ${d} NOT LIKE '00%' AND (${d} LIKE '0%' OR (${d} LIKE '1%' AND length(${d}) <> 11)) THEN 'MY'
    ELSE ${level(3, level(2, level(1, 'NULL')))} END`;
}

const nameToIso = (col: string) => `CASE lower(btrim(${col})) ${COUNTRIES.map(([iso, name]) => `WHEN ${q(name.toLowerCase())} THEN ${q(iso)}`).join(' ')} ELSE NULL END`;

export const countryNameSql = (iso: string) => `CASE ${iso} ${COUNTRIES.map(([c, name]) => `WHEN ${q(c)} THEN ${q(name)}`).join(' ')} ELSE NULL END`;

export function countryJoin(alias: string, p: { guest: string; nationalityName?: string | null }) {
  const stored = `CASE WHEN upper(btrim(COALESCE(${p.guest}.country_code, ''))) ~ '^[A-Z]{2}$' THEN upper(btrim(${p.guest}.country_code)) END`;
  const named = p.nationalityName ? nameToIso(p.nationalityName) : 'NULL';
  return `LEFT JOIN LATERAL (SELECT x.iso, CASE WHEN x.given IS NOT NULL THEN 'nationality' WHEN x.iso IS NOT NULL THEN 'phone' END AS src
    FROM (SELECT y.given, COALESCE(y.given, ${phoneCountrySql(`${p.guest}.phone`)}) AS iso
          FROM (SELECT COALESCE(${stored}, ${named}) AS given) y) x) ${alias} ON TRUE`;
}

export function countriesNamed(word: string): string[] {
  const w = word.trim().toLowerCase();
  if (w.length < 3 || /\d/.test(w)) return [];
  return COUNTRIES.filter(([, name]) => name.toLowerCase().includes(w)).map(c => c[0]).slice(0, 20);
}

export function parseCountries(v: string | null): string[] {
  return [...new Set((v ?? '').toUpperCase().split(',').map(s => s.trim()).filter(s => s === 'NONE' || KNOWN.has(s)))].slice(0, 40);
}

export function countryWhere(iso: string, codes: string[]): { sql: string; args: string[] } | null {
  if (!codes.length) return null;
  const real = codes.filter(c => c !== 'NONE');
  const parts = [real.length ? `${iso} IN (${real.map(() => '?').join(', ')})` : null, codes.includes('NONE') ? `${iso} IS NULL` : null].filter(Boolean);
  return { sql: `(${parts.join(' OR ')})`, args: real };
}

export const countryName = (iso: string | null | undefined) => (iso ? COUNTRIES.find(c => c[0] === iso)?.[1] ?? iso : null);
