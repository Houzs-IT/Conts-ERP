import { type Env, all, one, run, nowIso, inDemo } from './db';
import { peopleWithAccess, type Level } from './access';
import { hasColumn } from './auth';
import { hasRealEmail } from './fieldPin';

export type Channel = 'email' | 'whatsapp' | 'push' | 'in_app';

export interface Send {
  template: string;
  recipient: string;
  channel: Channel;
  subject?: string;
  body: string;
  html?: string;
  entityTable?: string;
  entityId?: string;
  urgent?: boolean;
  idempotencyKey?: string;
}

const QUIET_FROM = 22;
const QUIET_TO = 8;

function inQuietHours(now = new Date()) {
  const myt = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kuala_Lumpur' }));
  const h = myt.getHours();
  return h >= QUIET_FROM || h < QUIET_TO;
}

function nextSendTime(now = new Date()) {
  const myt = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Kuala_Lumpur' }));
  myt.setHours(QUIET_TO, 0, 0, 0);
  if (myt.getTime() <= now.getTime()) myt.setDate(myt.getDate() + 1);
  return myt.toISOString();
}

async function key(s: Send) {
  const raw = s.idempotencyKey ?? `${s.template}|${s.entityId ?? s.recipient}|${new Date().toISOString().slice(0, 13)}`;
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

export async function notify(env: Env, s: Send): Promise<{ state: 'sent' | 'queued' | 'failed'; reason?: string; id?: string }> {
  if (s.channel === 'email' && !hasRealEmail(s.recipient)) return { state: 'failed', reason: 'This account has no email address.' };
  const idem = await key(s);

  const existing = await one<{ state: string }>(env,
    'SELECT state FROM notification_log WHERE idempotency_key = ?', idem);
  if (existing) return { state: existing.state as 'sent' | 'queued' | 'failed', reason: 'already recorded' };

  const id = crypto.randomUUID();
  const queued = !s.urgent && inQuietHours();
  const lease = !queued && await hasSendLease(env);

  await run(env, `
    INSERT INTO notification_log (id, template, recipient, channel, entity_table, entity_id, idempotency_key, state, queued_at, subject, body${lease ? ', sending_until' : ''})
    VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?${lease ? ', ?' : ''})`,
    id, s.template, s.recipient, s.channel, s.entityTable ?? null, s.entityId ?? null, idem, nowIso(), s.subject ?? null, s.body, ...(lease ? [sendLeaseUntil()] : []));

  if (inDemo() && s.channel !== 'in_app' && s.channel !== 'push') return { state: 'queued', reason: 'Demo: not sent', id };

  if (queued) {
    return { state: 'queued', reason: `Quiet hours. Sending at ${nextSendTime().slice(11, 16)} MYT.`, id };
  }

  try {
    const providerId = await deliver(env, s);
    await run(env, `UPDATE notification_log SET state = 'sent', sent_at = ?, provider_message_id = ?${lease ? ', sending_until = NULL' : ''} WHERE id = ?`,
      nowIso(), providerId, id);
    return { state: 'sent', id };
  } catch (e) {
    const reason = e instanceof Error ? e.message : 'Unknown delivery error';
    await run(env, `UPDATE notification_log SET state = 'failed', error = ?${lease ? ', sending_until = NULL' : ''} WHERE id = ?`, reason, id);
    await run(env, 'UPDATE notification_log SET attempts = 1, next_attempt_at = ? WHERE id = ?', retryAt(1), id).catch(() => {});
    return { state: 'failed', reason, id };
  }
}

export const SEND_LEASE_MS = 10 * 60_000;
export const sendLeaseUntil = (now = Date.now()) => new Date(now + SEND_LEASE_MS).toISOString();
export const hasSendLease = (env: Env) => hasColumn(env, 'notification_log', 'sending_until').catch(() => false);

export const MAX_SEND_ATTEMPTS = 5;
export function retryAt(attempts: number, now = Date.now()) {
  return new Date(now + 5 * 60_000 * 4 ** Math.max(0, attempts - 1)).toISOString();
}

export async function deliver(env: Env, s: Send): Promise<string> {
  if (s.channel === 'in_app' || s.channel === 'push') {
    return 'internal';
  }

  if (s.channel === 'email') {
    const keyOk = (env as any).MAIL_API_KEY;
    if (!keyOk) throw new Error('Mail provider is not configured.');
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${keyOk}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: 'The Conts <noreply@theconts.com>',
        to: s.recipient,
        subject: s.subject ?? 'The Conts',
        text: s.body,
        ...(s.html ? { html: s.html } : {}),
      }),
    });
    if (!res.ok) throw new Error(`Mail provider returned ${res.status}`);
    const j = await res.json<{ id: string }>();
    return j.id;
  }

  const token = (env as any).WHATSAPP_TOKEN;
  const phoneId = (env as any).WHATSAPP_PHONE_ID;
  if (!token || !phoneId) throw new Error('WhatsApp is not configured.');
  const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: s.recipient.replace(/[^0-9]/g, ''),
      type: 'text',
      text: { body: s.body },
    }),
  });
  if (!res.ok) throw new Error(`WhatsApp returned ${res.status}`);
  const j = await res.json<{ messages: { id: string }[] }>();
  return j.messages?.[0]?.id ?? 'unknown';
}

const GROUPS: Record<string, { area: string; min: Level; staff: boolean; management: boolean }> = {
  ops: { area: 'operations', min: 'edit', staff: true, management: false },
  ops_managers: { area: 'operations', min: 'full', staff: true, management: false },
  managers: { area: 'operations', min: 'full', staff: true, management: true },
  finance: { area: 'finance', min: 'full', staff: true, management: true },
};

async function groupMembers(env: Env, group: string): Promise<string[] | null> {
  const g = GROUPS[group];
  if (!g) return null;
  const people = await peopleWithAccess(env, g.area, g.min);
  return people.filter(p => (p.kind === 'management' ? g.management : g.staff)).map(p => p.id);
}

export type NotifyTarget = string | string[] | { roles?: string[]; userIds?: (string | null | undefined)[] };

export interface UserNotice {
  kind: string;
  title: string;
  body?: string | null;
  link?: string | null;
  entityTable?: string;
  entityId?: string;
  dedupeKey?: string;
  except?: string | null;
  email?: boolean;
}

async function resolveTarget(env: Env, target: NotifyTarget): Promise<{ roles: string[]; userIds: string[] }> {
  if (Array.isArray(target)) return { roles: [], userIds: target.filter((x): x is string => !!x) };
  const names = typeof target === 'string' ? [target] : target.roles ?? [];
  const userIds = typeof target === 'string' ? [] : (target.userIds ?? []).filter((x): x is string => !!x);
  const roles: string[] = [];
  for (const name of names) {
    const members = await groupMembers(env, name);
    if (members) userIds.push(...members); else roles.push(name);
  }
  return { roles, userIds };
}

export async function notifyUsers(env: Env, target: NotifyTarget, n: UserNotice): Promise<{ created: number }> {
  try {
    const { roles, userIds } = await resolveTarget(env, target);
    if (!roles.length && !userIds.length) return { created: 0 };
    const people = await all<{ id: string; email: string | null }>(env, `
      SELECT id, email FROM users
      WHERE is_active = 1
        AND (id IN (SELECT jsonb_array_elements_text(?::text::jsonb))
             OR (role <> 'owner' AND role IN (SELECT jsonb_array_elements_text(?::text::jsonb))))
        AND id IS DISTINCT FROM ?`,
      JSON.stringify(userIds), JSON.stringify(roles), n.except ?? null);
    if (!people.length) return { created: 0 };
    const now = nowIso();
    const rows = people.map(p => ({
      id: crypto.randomUUID(), user_id: p.id, kind: n.kind, title: n.title.slice(0, 200), body: n.body ? n.body.slice(0, 1000) : null,
      link: n.link ?? null, entity_table: n.entityTable ?? null, entity_id: n.entityId ?? null, dedupe_key: n.dedupeKey ?? null, created_at: now,
    }));
    const made = await all<{ user_id: string }>(env, `
      INSERT INTO user_notifications (id, user_id, kind, title, body, link, entity_table, entity_id, dedupe_key, created_at)
      SELECT x.id, x.user_id, x.kind, x.title, x.body, x.link, x.entity_table, x.entity_id, x.dedupe_key, x.created_at
      FROM jsonb_to_recordset(?::text::jsonb) AS x(id text, user_id text, kind text, title text, body text, link text, entity_table text, entity_id text, dedupe_key text, created_at text)
      ON CONFLICT (user_id, dedupe_key) DO NOTHING
      RETURNING user_id`, JSON.stringify(rows));

    if (n.email && (env as any).MAIL_API_KEY && made.length) {
      const fresh = new Set(made.map(m => m.user_id));
      for (const p of people) {
        if (!fresh.has(p.id) || !p.email) continue;
        try {
          await notify(env, { template: `staff.${n.kind}`, recipient: p.email, channel: 'email', subject: n.title, body: [n.body, n.link ? `Open: ${n.link}` : null].filter(Boolean).join('\n\n'), entityTable: n.entityTable, entityId: n.entityId });
        } catch { /* recorded in notification_log by notify(); the notice above already landed */ }
      }
    }
    return { created: made.length };
  } catch (e) {
    await run(env, `INSERT INTO audit_log (actor_id, actor_label, action, entity_table, entity_id, after_state, source, occurred_at) VALUES (NULL, 'Notifications', 'notification.failed', ?, ?, ?, 'system', ?)`,
      n.entityTable ?? 'user_notifications', n.entityId ?? n.kind, JSON.stringify({ kind: n.kind, error: e instanceof Error ? e.message : String(e) }), nowIso()).catch(() => {});
    return { created: 0 };
  }
}

export async function taskPeople(env: Env, taskId: string): Promise<string[]> {
  try {
    const r = await all<{ id: string | null }>(env, `
      SELECT t.assignee_id AS id FROM tasks t WHERE t.id = ? AND t.assignee_id IS NOT NULL
      UNION SELECT c.user_id FROM tasks t JOIN cleaners c ON c.id = t.cleaner_id WHERE t.id = ? AND c.user_id IS NOT NULL`, taskId, taskId);
    if (await hasColumn(env, 'task_cleaners', 'task_id').catch(() => false)) {
      r.push(...await all<{ id: string | null }>(env, 'SELECT user_id AS id FROM task_cleaners WHERE task_id = ? AND user_id IS NOT NULL', taskId));
    }
    return [...new Set(r.map(x => x.id).filter((x): x is string => !!x))];
  } catch { return []; }
}

export async function technicianFor(env: Env, name: string | null | undefined): Promise<string[]> {
  if (!name?.trim()) return [];
  try {
    const r = await all<{ id: string }>(env, `SELECT id FROM users WHERE is_active = 1 AND role IN ('technician','housekeeper','operations_staff') AND lower(full_name) = lower(?)`, name.trim());
    return r.map(x => x.id);
  } catch { return []; }
}
