import { fail } from './db';
import { parsePhone } from '../../src/lib/phone';

export type Fields = Record<string, string>;

const absent = (v: unknown) => v === undefined || v === null || v === '';

interface NumOpts { label?: string; required?: boolean; min?: number; max?: number }

export function checkSen(fields: Fields, key: string, v: unknown, o: NumOpts = {}) {
  const label = o.label ?? 'Amount';
  if (absent(v)) { if (o.required) fields[key] = `${label} is required.`; return; }
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) { fields[key] = `${label} must be an amount in ringgit, e.g. 12.30.`; return; }
  const min = o.min ?? 0;
  if (v < min) fields[key] = min === 0 ? `${label} cannot be negative.` : `${label} must be at least RM ${(min / 100).toFixed(2)}.`;
  else if (o.max != null && v > o.max) fields[key] = `${label} must be RM ${(o.max / 100).toFixed(2)} or less.`;
}

export function checkInt(fields: Fields, key: string, v: unknown, o: NumOpts = {}) {
  const label = o.label ?? 'This';
  if (absent(v)) { if (o.required) fields[key] = `${label} is required.`; return; }
  if (typeof v !== 'number' || !Number.isSafeInteger(v)) { fields[key] = `${label} must be a whole number.`; return; }
  if (o.min != null && v < o.min) fields[key] = `${label} must be at least ${o.min}.`;
  else if (o.max != null && v > o.max) fields[key] = `${label} must be ${o.max} or less.`;
}

export function checkNumber(fields: Fields, key: string, v: unknown, o: NumOpts & { decimals?: number } = {}) {
  const label = o.label ?? 'This';
  if (absent(v)) { if (o.required) fields[key] = `${label} is required.`; return; }
  if (typeof v !== 'number' || !Number.isFinite(v)) { fields[key] = `${label} must be a number.`; return; }
  if (o.decimals != null && Math.abs(Math.round(v * 10 ** o.decimals) - v * 10 ** o.decimals) > 1e-6) {
    fields[key] = `${label} can have at most ${o.decimals} decimal places.`; return;
  }
  if (o.min != null && v < o.min) fields[key] = `${label} must be at least ${o.min}.`;
  else if (o.max != null && v > o.max) fields[key] = `${label} must be ${o.max} or less.`;
}

export function checkDate(fields: Fields, key: string, v: unknown, o: { label?: string; required?: boolean; min?: string; max?: string } = {}) {
  const label = o.label ?? 'Date';
  if (absent(v)) { if (o.required) fields[key] = `${label} is required.`; return; }
  if (typeof v !== 'string' || !isIsoDate(v)) { fields[key] = `${label} must be a real date.`; return; }
  if (o.min && v < o.min) fields[key] = `${label} must be on or after ${o.min}.`;
  else if (o.max && v > o.max) fields[key] = `${label} must be on or before ${o.max}.`;
}

export function isIsoDate(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

export function checkTime(fields: Fields, key: string, v: unknown, o: { label?: string; required?: boolean } = {}) {
  const label = o.label ?? 'Time';
  if (absent(v)) { if (o.required) fields[key] = `${label} is required.`; return; }
  if (typeof v !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(v)) fields[key] = `${label} must be a time such as 15:00.`;
}

export function checkPhone(fields: Fields, key: string, v: unknown, o: { label?: string; required?: boolean } = {}) {
  const label = o.label ?? 'Phone';
  if (absent(v)) { if (o.required) fields[key] = `${label} is required.`; return; }
  if (typeof v !== 'string' || !/^\+?[\d\-() ]+$/.test(v.trim())) { fields[key] = `${label} can only hold digits, spaces, dashes and a leading +.`; return; }
  const p = parsePhone(v);
  if (!p?.possible) fields[key] = `${label} is not a complete number for its country. Start with + and the country code, e.g. +60 12-345 6789 or +44 7700 900123.`;
}

export function checkEmail(fields: Fields, key: string, v: unknown, o: { label?: string } = {}) {
  if (absent(v)) return;
  if (typeof v !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim())) fields[key] = `${o.label ?? 'Email'} does not look right. Check it, or leave it blank.`;
}

export function invalid(fields: Fields, message = 'Some fields need attention.') {
  return Object.keys(fields).length ? fail('VALIDATION', message, 422, fields) : null;
}
