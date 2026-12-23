import { type Env, all, one, run, nowIso } from './db';
import { hasColumn } from './auth';
import { listEmployees } from './hr';
import type { Employee } from './hrFields';

export type PinRequest = { userId: string; requestedAt: string }
  & Pick<Employee, 'name' | 'phone' | 'employeeId' | 'cleanerId' | 'technicianId' | 'renovatorId' | 'cleanerActive' | 'technicianActive'>;

export const hasPinRequests = (env: Env): Promise<boolean> => hasColumn(env, 'pin_requests', 'user_id');

export async function openPinRequest(env: Env, userId: string): Promise<boolean> {
  return !!(await one(env,
    'INSERT INTO pin_requests (user_id, requested_at) VALUES (?, ?) ON CONFLICT (user_id) DO NOTHING RETURNING user_id',
    userId, nowIso()));
}

export async function clearPinRequest(env: Env, userId: string): Promise<void> {
  if (await hasPinRequests(env)) await run(env, 'DELETE FROM pin_requests WHERE user_id = ?', userId);
}

export async function waitingPinRequests(env: Env): Promise<PinRequest[]> {
  if (!(await hasPinRequests(env))) return [];
  const requests = await all<{ user_id: string; requested_at: string }>(env, 'SELECT user_id, requested_at FROM pin_requests ORDER BY requested_at');
  if (!requests.length) return [];
  const activeByUserId = new Map((await listEmployees(env)).filter(person => person.isActive).map(person => [person.userId, person]));
  return requests.flatMap(request => {
    const person = activeByUserId.get(request.user_id);
    if (!person) return [];
    const { name, phone, employeeId, cleanerId, technicianId, renovatorId, cleanerActive, technicianActive } = person;
    return [{ userId: request.user_id, requestedAt: request.requested_at, name, phone, employeeId, cleanerId, technicianId, renovatorId, cleanerActive, technicianActive }];
  });
}

export const maskedEmail = (email: string): string => `${email.slice(0, 1)}\u2022\u2022\u2022${email.slice(email.lastIndexOf('@'))}`;
