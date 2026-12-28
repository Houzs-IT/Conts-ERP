const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function mytParts(iso: string): { day: string; hm: string } | null {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const s = new Date(ms + 8 * 3600e3).toISOString();
  return { day: s.slice(0, 10), hm: s.slice(11, 16) };
}

export interface NextCheckInInput {
  day: string;
  reservationTime: string | null | undefined;
  taskNextGuestAt?: string | null;
  standard?: string;
}

export function nextCheckIn({ day, reservationTime, taskNextGuestAt, standard = '15:00' }: NextCheckInInput): string | null {
  if (reservationTime === null || reservationTime === undefined) return null;
  const booked = HHMM.test(reservationTime) ? reservationTime : null;
  if (booked && booked !== standard) return booked;
  const own = taskNextGuestAt ? mytParts(taskNextGuestAt) : null;
  if (own && own.day === day) return own.hm;
  return booked ?? (HHMM.test(standard) ? standard : '15:00');
}

const nextDay = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);

export function cleanDeadline(day: string, checkIn: string | null | undefined): number {
  if (!DAY.test(day)) return NaN;
  return checkIn && HHMM.test(checkIn) ? Date.parse(`${day}T${checkIn}:00+08:00`) : Date.parse(`${nextDay(day)}T00:00:00+08:00`);
}

export interface CleanOverdueInput { day: string; checkIn: string | null | undefined; done: boolean }

export function isCleanOverdue({ day, checkIn, done }: CleanOverdueInput, now: number): boolean {
  if (done) return false;
  const at = cleanDeadline(day, checkIn);
  return Number.isFinite(at) && now >= at;
}

export function openToTake<T extends { day: string; done: boolean }>(jobs: T[], now: number): T[] {
  return jobs.filter(j => !isCleanOverdue({ day: j.day, checkIn: null, done: j.done }, now));
}

export function daysPast(day: string, now: number): number {
  if (!DAY.test(day)) return 0;
  const today = new Date(now + 8 * 3600e3).toISOString().slice(0, 10);
  return Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 864e5));
}
