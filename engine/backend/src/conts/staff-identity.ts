import type { MiddlewareHandler } from 'hono';
import { getSupabaseService } from '../db/supabase';
/* eslint-disable @typescript-eslint/no-explicit-any -- Hono context and PostgREST client, untyped as in the routes they sit beside */

export interface Staff {
  userId: string; name: string; email: string; departmentId: string | null; side: string | null; role: string; field: boolean;
}

const FIELD_ROLES = new Set(['housekeeper', 'technician', 'renovator']);
const MAX_AGE_MS = 60_000;
const enc = new TextEncoder();
const b64url = (bytes: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), ch => ch.charCodeAt(0));
const hmacKey = (secret: string, use: 'sign' | 'verify') =>
  crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use]);

export async function signStaffAssertion(secret: string, a: { userId: string; email: string; exp: number }): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ aud: 'claims', userId: a.userId, email: a.email, exp: a.exp })));
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

export async function verifyStaffAssertion(secret: string, token: string, now = Date.now()): Promise<{ userId: string; email: string } | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  try {
    if (!(await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), fromB64url(sig), enc.encode(body)))) return null;
    const a = JSON.parse(new TextDecoder().decode(fromB64url(body))) as { aud?: unknown; userId?: unknown; email?: unknown; exp?: unknown };
    if (a.aud !== 'claims' || typeof a.userId !== 'string' || typeof a.email !== 'string' || typeof a.exp !== 'number') return null;
    if (a.exp < now || a.exp > now + MAX_AGE_MS) return null;
    return { userId: a.userId, email: a.email };
  } catch { return null; }
}

export async function staffByEmail(sb: any, email: string): Promise<Staff | null | 'unavailable'> {
  const e = email.trim().toLowerCase();
  if (!e) return null;
  const { data, error } = await sb.schema('public').from('conts_staff')
    .select('id, full_name, email, department_id, department_side, role, active')
    .ilike('email', e.replace(/[\\%_]/g, (m: string) => `\\${m}`));
  if (error) return 'unavailable';
  const row = ((data ?? []) as Array<Record<string, unknown>>).find(r => String(r.email ?? '').toLowerCase() === e && r.active === true);
  if (!row) return null;
  return {
    userId: String(row.id), name: String(row.full_name ?? ''), email: String(row.email),
    departmentId: (row.department_id as string | null) ?? null, side: (row.department_side as string | null) ?? null,
    role: String(row.role ?? ''), field: FIELD_ROLES.has(String(row.role ?? '')),
  };
}

const unavailable = (c: any) => c.json({ error: 'unavailable', message: 'The staff list could not be read. Try again in a moment.' }, 503);
const refuse = (c: any) => c.json({ error: 'not_staff', message: 'You are not signed in as a member of staff.' }, 401);

export const staffFromSession: MiddlewareHandler = async (c: any, next) => {
  const email = (c.get('user') as { email?: string } | undefined)?.email;
  const staff = email ? await staffByEmail(c.get('supabase'), email) : null;
  if (staff === 'unavailable') return unavailable(c);
  if (!staff) return refuse(c);
  c.set('staff', staff);
  await next();
};

export const staffFromAssertion: MiddlewareHandler = async (c: any, next) => {
  const secret = (c.env as { CONTS_SSO_SECRET?: string } | undefined)?.CONTS_SSO_SECRET;
  if (!secret || secret.length < 32) return c.json({ error: 'not_configured', message: 'Staff claims are not set up on this server.' }, 503);
  const token = c.req.header('x-conts-staff');
  const a = token ? await verifyStaffAssertion(secret, token) : null;
  const staff = a ? await staffByEmail(c.get('supabase'), a.email) : null;
  if (staff === 'unavailable') return unavailable(c);
  if (!a || !staff || staff.userId !== a.userId) return refuse(c);
  c.set('staff', staff);
  await next();
};

export const claimsClient: MiddlewareHandler = async (c: any, next) => {
  c.set('supabase', getSupabaseService(c.env));
  await next();
};
