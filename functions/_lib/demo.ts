import { type Env, one } from './db';
import type { Session } from './auth';

/** Demo mode (Owner Hub plan, owner, 2 Nov 2026; migrations 0199, 0203). A staff member's own switch: while it is on,
 *  the session middleware runs the request in Demo (db.ts runDemo), so every screen shows the real rows (read live)
 *  together with the demo store, and every change saves into the store. Which routes stay live or are refused is
 *  written in the middleware (DEMO_LIVE, DEMO_REFUSED). tablesFor() below predates that and names the same views. */

export const DEMO_COOKIE = 'tc_demo';

/** Who may turn Demo mode on (owner, 2 Nov 2026): management and sales staff. Sales staff are desk accounts in the
 *  Sales department. Owner, cleaner and technician accounts never may (the session middleware also keeps them off
 *  /api/demo). */
const DEMO_DEPARTMENTS = ['sales'];

export async function demoAllowed(env: Env, session: Pick<Session, 'role' | 'departmentId'>): Promise<boolean> {
  // Demo mode reads real rows, so the store reviewer never has it.
  if (env.REVIEW) return false;
  if (session.role === 'management') return true;
  if (session.role !== 'operations_staff' || !session.departmentId) return false;
  const d = await one<{ name: string }>(env, 'SELECT name FROM departments WHERE id = ?', session.departmentId);
  return !!d && DEMO_DEPARTMENTS.includes(d.name.trim().toLowerCase());
}

export const demoAsked = (request: Request): boolean =>
  new RegExp(`(?:^|;\\s*)${DEMO_COOKIE}=1(?:;|$)`).test(request.headers.get('cookie') ?? '');

export async function demoOn(env: Env, request: Request, session: Pick<Session, 'role' | 'departmentId'>): Promise<boolean> {
  return demoAsked(request) && demoAllowed(env, session);
}

export interface Tables { reservations: string; reviews: string; units: string; owners: string; guests: string }
const LIVE: Tables = { reservations: 'reservations', reviews: 'reviews', units: 'units', owners: 'owners', guests: 'guests' };
const SAMPLE: Tables = { reservations: 'demo.v_reservations', reviews: 'demo.v_reviews', units: 'demo.v_units', owners: 'demo.v_owners', guests: 'demo.v_guests' };

export const tablesFor = (demo: boolean): Tables => (demo ? SAMPLE : LIVE);
export const sourceSql = (demo: boolean, alias: string) => (demo ? `${alias}.demo_source` : `'real'::text`);

export const sampleOf = (source: unknown): 'demo' | 'shadow' | undefined =>
  source === 'demo' || source === 'shadow' ? source : undefined;

export const newDemoId = (kind: 'r' | 'v' | 'g' | 'u' | 'o') => `demo-${kind}-${crypto.randomUUID()}`;
