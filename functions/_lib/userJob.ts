import { type Env } from './db';
import { hasColumn } from './auth';

export const userJobReady = (env: Env) => hasColumn(env, 'users', 'department');

export const JOB_MAX = 80;

export function cleanJob(b: Record<string, unknown> | null | undefined, fields: Record<string, string>): { department?: string | null; position?: string | null } {
  const out: { department?: string | null; position?: string | null } = {};
  for (const k of ['department', 'position'] as const) {
    if (!b || !(k in b) || b[k] === undefined) continue;
    const v = b[k];
    if (v !== null && typeof v !== 'string') { fields[k] = 'Enter text.'; continue; }
    const s = (v ?? '').trim().replace(/\s+/g, ' ');
    if (s.length > JOB_MAX) { fields[k] = `${JOB_MAX} characters at most.`; continue; }
    out[k] = s || null;
  }
  return out;
}
