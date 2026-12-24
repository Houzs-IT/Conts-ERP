export const fmtMoney = (n: number): string =>
  n.toLocaleString('en-MY', { maximumFractionDigits: 0 });

export const fmtRM = (n: number): string => `RM ${fmtMoney(n)}`;

export const fmtSen = (centi: number | null | undefined): string => {
  const n = Number(centi);
  if (centi == null || !Number.isFinite(n)) return '—';
  return `RM ${(n / 100).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

export const fmtMoneySen = (
  centi: number | null | undefined,
  currency = 'MYR',
): string => {
  const n = Number(centi);
  if (centi == null || !Number.isFinite(n)) return '—';
  const code = !currency || currency.toUpperCase() === 'MYR' ? 'RM' : currency;
  return `${code} ${(n / 100).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
};

export const fmtQty = (n: number | null | undefined): string => {
  if (n == null) return '—';
  return n.toLocaleString('en-MY', { maximumFractionDigits: 0 });
};

/* ── THE ONE DATE RULE ───────────────────────────────────────────────────────
   DD/MM/YYYY, numeric, day-first (Malaysian standard). Ruled twice by the
   owner and written into the tree both times:
     · frontend/src/lib/utils.ts — "House style is numeric DD/MM/YYYY (owner
       requirement — no 'Jun'/'Jul' month names anywhere on the desktop app)"
     · this file, below — "System-wide canonical display format
       (Commander 2026-06-18)"
   and then re-derived by hand ~30 more times in four other spellings, which is
   why one screen could show "Aug 16, 2026" in the header and "12/09/2026" on
   the line beneath it. `fmtDate` / `fmtDateTime` are now the ONLY place the
   shape is written. backend/scripts/check-date-formatting.mjs fails the build
   on a new hand-rolled one.

   WHY THE PARSING IS EXPLICIT AND NOT `new Date(x)`. The previous body was
   `new Date(d).toLocaleDateString('en-GB', …)` and it was wrong twice over:

   1. `new Date('2026-08-16')` is parsed by the spec as UTC MIDNIGHT. Rendered
      in any negative-offset zone that is 15 August. Malaysia is UTC+8 so it
      looked right in the office and was wrong for anyone else — the exact trap
      SalesOrderDetail.tsx documents dodging by hand.
   2. `toLocaleDateString` with NO `timeZone` renders in the VIEWER's zone, so a
      real instant near midnight showed a different day per machine.

   So: a value that carries NO zone (a date-only column, a datetime-local
   wall-clock field) is displayed VERBATIM — never round-tripped through a Date,
   never converted. A value that IS a real instant is converted ONCE, into
   Malaysian time, by fixed +08:00 arithmetic rather than an ICU timezone
   lookup. Malaysia has had no DST and no offset change since 1982, the same
   assumption `todayMY` below already makes, and it gives byte-identical output
   in a browser, in Workers and under vitest.

   DISPLAY ONLY. Never feed the output to a date input, an API payload or
   AutoCount — those stay ISO. Use `todayMY` / the raw ISO value for those. */

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DASH = '—';

const ymdText = (p: DateParts): string => `${p.dd}/${p.mm}/${p.yyyy}`;

type DateParts = { yyyy: string; mm: string; dd: string; hh: string; mi: string; ss: string };

const pad2 = (n: number): string => String(n).padStart(2, '0');

function mytParts(date: Date): DateParts | null {
  const t = date.getTime();
  if (!Number.isFinite(t)) return null;
  const s = new Date(t + MYT_OFFSET_MS);
  return {
    yyyy: String(s.getUTCFullYear()),
    mm: pad2(s.getUTCMonth() + 1),
    dd: pad2(s.getUTCDate()),
    hh: pad2(s.getUTCHours()),
    mi: pad2(s.getUTCMinutes()),
    ss: pad2(s.getUTCSeconds()),
  };
}

function dateParts(d: Date | string | number | null | undefined): DateParts | null {
  if (d == null) return null;
  if (d instanceof Date) return mytParts(d);
  if (typeof d === 'number') return Number.isFinite(d) ? mytParts(new Date(d)) : null;

  const s = d.trim();
  if (s === '') return null;

  const ymd = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(s);
  if (ymd) return { yyyy: ymd[1], mm: ymd[2], dd: ymd[3], hh: '00', mi: '00', ss: '00' };
  const dmy = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(s);
  if (dmy) return { yyyy: dmy[3], mm: dmy[2], dd: dmy[1], hh: '00', mi: '00', ss: '00' };

  const wall = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?$/.exec(s);
  if (wall && !/[Zz]$|[+-]\d{2}:?\d{2}$/.test(s)) {
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
      return mytParts(new Date(s.replace(' ', 'T') + 'Z'));
    }
    const time = s.slice(11);
    return {
      yyyy: wall[1],
      mm: wall[2],
      dd: wall[3],
      hh: time.slice(0, 2) || '00',
      mi: time.slice(3, 5) || '00',
      ss: time.slice(6, 8) || '00',
    };
  }

  return mytParts(new Date(s));
}

export const fmtDate = (d: Date | string | number | null | undefined): string => {
  const p = dateParts(d);
  return p === null ? DASH : ymdText(p);
};

export const fmtDateTime = (d: Date | string | number | null | undefined): string => {
  const p = dateParts(d);
  return p === null ? DASH : `${ymdText(p)} ${p.hh}:${p.mi}`;
};

export const fmtDayMonth = (d: Date | string | number | null | undefined): string => {
  const p = dateParts(d);
  return p === null ? DASH : `${p.dd}/${p.mm}`;
};

export const fmtDayMonthRange = (
  from: Date | string | number | null | undefined,
  to: Date | string | number | null | undefined,
): string => {
  const start = fmtDayMonth(from);
  const end = to == null ? start : fmtDayMonth(to);
  return end === start || end === DASH ? start : `${start} - ${end}`;
};

export const fmtTime = (d: Date | string | number | null | undefined): string => {
  const p = dateParts(d);
  return p === null ? DASH : `${p.hh}:${p.mi}`;
};

export const fmtTimestamp = (d: Date | string | number | null | undefined): string => {
  const p = dateParts(d);
  return p === null ? DASH : `${ymdText(p)} ${p.hh}:${p.mi}:${p.ss}`;
};

export const isoForExport = (v: string | number | null | undefined): string | number => {
  if (typeof v !== 'string') return v ?? '';
  const m = /^(\d{4})\/(\d{2})\/(\d{2})$/.exec(v.trim());
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  const d = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v.trim()); // the display shape, day first
  return d ? `${d[3]}-${d[2]}-${d[1]}` : v;
};

export const fmtDateOrDash = (d: Date | string | number | null | undefined): string => fmtDate(d);

export const todayMY = (): string => new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);

export const daysAgo = (d: Date | string | number, now: Date = new Date()): string => {
  const date = d instanceof Date ? d : new Date(d);
  const ms = now.getTime() - date.getTime();
  const days = Math.round(ms / (24 * 60 * 60 * 1000));
  if (days === 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days === -1) return 'tomorrow';
  if (days > 0) return `${days} days ago`;
  return `in ${-days} days`;
};

export const pricingRange = (min: number | null, max?: number | null): string => {
  if (min === null || min === undefined) return 'TBC';
  if (max === null || max === undefined || max === min) return `from RM ${fmtMoney(min)}`;
  return `RM ${fmtMoney(min)} – ${fmtMoney(max)}`;
};

export const fmtSenParen = (centi: number | null | undefined): string => {
  const n = Number(centi);
  if (centi == null || !Number.isFinite(n)) return '—';
  return n < 0 ? `(${fmtSen(-n)})` : fmtSen(n);
};

export const fmtSenPlain = (centi: number | null | undefined): string => {
  const n = Number(centi);
  if (centi == null || !Number.isFinite(n)) return '—';
  const s = (Math.abs(n) / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n < 0 ? `(${s})` : s;
};

export const csvSafe = (v: string): string => (/^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s().,-]+$/.test(v) ? `'${v}` : v);
