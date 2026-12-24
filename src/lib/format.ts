/**
 * Formatting rules from copy.md section 13. Money is integer sen everywhere in
 * transport and state; it only becomes a string at the edge, here.
 *
 * ONE implementation for the whole system (owner, 3 Nov 2026: "one change applies everywhere"). The date, time and
 * sen-money shapes are not written here: they come from the supply-chain engine's canonical module,
 * engine/frontend/src/vendor/shared/format.ts (fmtDate, fmtDateTime, fmtDayMonth, fmtTime, fmtSen), which the engine's
 * own screens and PDFs use and its tests pin. The server (functions/_lib/dates.ts) imports the same file. Change a
 * date or money shape there and Property OS, the server and the engine all follow.
 */
import { fmtDate, fmtDateTime, fmtDayMonth, fmtTime, fmtSen } from '../../engine/frontend/src/vendor/shared/format';


const MYT = 'Asia/Kuala_Lumpur';


export const rm = (sen: number, opts?: { cents?: boolean }) => {
  if (opts?.cents ?? true) return fmtSen(Math.round(sen) || 0);
  const v = Math.round(sen / 100) || 0;
  return 'RM ' + v.toLocaleString('en-MY', { maximumFractionDigits: 0 });
};

export const rmShort = (sen: number) => rm(sen, { cents: false });

export const rmDeduction = (sen: number) => '− ' + rm(Math.abs(sen));

export const rmCompact = (sen: number) => {
  const v = Math.abs(sen) / 100, sign = sen < 0 ? '− ' : '';
  if (v >= 1e6) return `${sign}RM ${(v / 1e6).toFixed(v >= 1e7 ? 0 : 1)}M`;
  if (v >= 1e3) return `${sign}RM ${(v / 1e3).toFixed(v >= 1e4 ? 0 : 1)}k`;
  return `${sign}RM ${Math.round(v)}`;
};

export const percent = (n: number) => `${n.toFixed(1)}%`;

export const rating = (n: number, detail = false) =>
  detail ? `${n.toFixed(2)} / 5` : n.toFixed(2);

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const mytParts = (iso: string) => {
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (ymd) return { y: Number(ymd[1]), m: Number(ymd[2]) - 1, d: Number(ymd[3]) };
  const [y, m, d] = new Date(iso).toLocaleDateString('en-CA', { timeZone: MYT }).split('-').map(Number);
  return { y, m: m - 1, d };
};

const md = (iso: string) => fmtDayMonth(iso);

export const date = (iso: string) => fmtDate(iso);

export const dateIn = (locale: string, day: string, opts: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale, { ...opts, timeZone: MYT }).format(new Date(`${day.slice(0, 10)}T12:00:00+08:00`));

export const dateRange = (fromIso: string, toIso: string) => `${date(fromIso)} – ${date(toIso)}`;

export const time = (iso: string) => fmtTime(iso);

export const timeWithZone = (iso: string) => `${time(iso)} MYT`;

export const unitRef = (propertyName: string, unitNumber: string) => `${propertyName} ${unitNumber}`;

export const masked = (tail: string) => `••••${tail}`;

export const nights = (n: number) => `${n} ${n === 1 ? 'night' : 'nights'}`;
export const guests = (n: number) => `${n} ${n === 1 ? 'guest' : 'guests'}`;

export const todayMyt = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return d.toLocaleDateString('en-CA', { timeZone: MYT });
};

export const monthLabel = (iso: string, opts?: { long?: boolean }) => {
  const p = mytParts(iso.length === 7 ? `${iso}-01` : iso);
  return `${(opts?.long ? MONTHS_LONG : MONTHS)[p.m]} ${p.y}`;
};

export const year = (iso: string) => String(mytParts(iso).y);

export const dateTime = (iso: string) => fmtDateTime(iso);

export const dateShort = (iso: string) => md(iso);

export const dateLong = (iso: string) => {
  const p = mytParts(iso);
  const day = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()];
  return `${day}, ${date(iso)}`;
};

export const weekdayShort = (iso: string) => {
  const p = mytParts(iso);
  return WEEKDAYS[new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()];
};

export const weekdayDay = (iso: string) => {
  const p = mytParts(iso);
  return `${WEEKDAYS[new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()]} ${p.d}`;
};

export const relative = (iso: string, now: Date = new Date()) => {
  const then = new Date(iso);
  const diffMin = Math.floor((now.getTime() - then.getTime()) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} ${diffHours === 1 ? 'hour' : 'hours'} ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  return date(iso);
};

export const dateInputValue = (iso: string) =>
  iso ? new Date(iso).toLocaleDateString('en-CA', { timeZone: MYT }) : '';

export const fileStamp = (iso?: string) =>
  (iso ? new Date(iso) : new Date()).toLocaleDateString('en-CA', { timeZone: MYT });

export const count = (n: number) => n.toLocaleString('en-MY');

export const plural = (n: number, one: string, many = `${one}s`) => `${count(n)} ${n === 1 ? one : many}`;

export const greetName = (fullName: string | null | undefined, fallback = 'there') => {
  const words = (fullName ?? '').trim().split(/\s+/).filter(Boolean);
  const title = /^(mr|mrs|ms|miss|mdm|madam|dr|prof|encik|en|puan|pn|cik|tuan|dato'?|datin|tan sri|sir)\.?$/i;
  while (words.length > 1 && title.test(words[0])) words.shift();
  return words[0] ?? fallback;
};

export const humanize = (code: string) => code.replace(/[_.]+/g, ' ').trim().toLowerCase().replace(/^./, c => c.toUpperCase());

const KEEP_UPPER = new Set(['SDN', 'BHD', 'PLT', 'LLP', 'A/L', 'A/P', 'B/L', 'S/O', 'D/O',
  'KL', 'PJ', 'DK', 'RC', 'JB', 'KLCC', 'KLIA', 'TTDI', 'OUG', 'USJ', 'MRT', 'LRT', 'YTL', 'UOA', 'II', 'III', 'IV']);

const displayWord = (w: string, place = false) => {
  if (!/[A-Za-z]/.test(w)) return w;
  const bare = w.replace(/[.,()]/g, '');
  if (/\d/.test(w)) return /^\d+(ST|ND|RD|TH)$/i.test(bare) ? w.toLowerCase() : w;
  const upper = w === w.toUpperCase(), lower = w === w.toLowerCase();
  if (!upper && !lower) return w;
  if (upper && (KEEP_UPPER.has(bare.toUpperCase()) || (place && bare.length <= 3 && !/[AEIOUY]/.test(bare)))) return w;
  return w.toLowerCase().replace(/(^|[-'(/&])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase());
};

const titleWords = (s: string, place = false) => s.split(/(\s+)/).map(w => displayWord(w, place)).join('');

export const titleCase = (name: string) => (!name || /^[A-Z]{1,3}$/.test(name.trim()) ? name : titleWords(name));

export const buildingName = (name: string | null | undefined) => (name ? titleWords(name.trim(), true) : '');

export const initials = (name: string): string =>
  name.split(/[\s-]+/).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();

export const personName = (name: string | null | undefined) => {
  const n = (name ?? '').trim();
  if (!n) return '';
  return titleCase(n);
};

export const weekdayDate = (iso: string) => {
  const p = mytParts(iso);
  return `${WEEKDAYS[new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay()]} ${md(iso)}`;
};

export const dateTimeShort = (iso: string) => `${dateShort(iso)} ${time(iso)}`;

export const rmRange = (loSen: number, hiSen: number) =>
  loSen === hiSen ? rmShort(loSen) : `${rmShort(loSen)}–${count(Math.round(hiSen / 100))}`;

export const amount = (sen: number, opts?: { cents?: boolean }) => {
  const showCents = opts?.cents ?? true;
  return (sen / 100).toLocaleString('en-MY', { minimumFractionDigits: showCents ? 2 : 0, maximumFractionDigits: showCents ? 2 : 0 });
};
