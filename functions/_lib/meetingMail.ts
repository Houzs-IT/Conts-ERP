import type { Env } from './db';

export interface HubMail { id: number; from: string; to: string[]; subject: string; html: string; text: string }
export type SendOne = (m: HubMail) => Promise<string | null>;

const TIMEOUT_MS = 20_000;

export async function collectAndSend(base: string, key: string, send: SendOne): Promise<{ sent: number; failed: number }> {
  const call = (path: string, body: unknown) => fetch(`${base}/api/v1/sys/meetings${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'X-Reporter-Id': 'mail', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const res = await call('/mail/claim', {});
  if (!res.ok) throw new Error(`the hub answered ${res.status}`);
  const mail = ((await res.json()) as { mail?: HubMail[] }).mail ?? [];
  const results: { id: number; error: string | null }[] = [];
  for (const m of mail) {
    let error: string | null;
    try { error = await send(m); } catch (e) { error = e instanceof Error ? e.message : String(e); }
    results.push({ id: m.id, error });
  }
  if (results.length) {
    const done = await call('/mail/results', { results });
    if (!done.ok) throw new Error(`the hub did not take the results (${done.status})`);
  }
  return { sent: results.filter(r => !r.error).length, failed: results.filter(r => r.error).length };
}

export function viaContsMail(env: Env): SendOne {
  return async (m) => {
    const key = ((env as { MAIL_API_KEY?: string }).MAIL_API_KEY ?? '').trim();
    if (!key) return 'Mail is not set up here (MAIL_API_KEY).';
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from: m.from, to: m.to, subject: m.subject, html: m.html, text: m.text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? null : `Resend answered ${res.status}: ${(await res.text().catch(() => '')).slice(0, 200)}`;
  };
}

export async function sendMeetingMail(env: Env): Promise<{ sent: number; failed: number }> {
  const base = (env.IT_HUB_URL ?? '').trim().replace(/\/+$/, '');
  const key = (env.IT_HUB_API_KEY ?? '').trim();
  if (!base || !key) return { sent: 0, failed: 0 };
  return collectAndSend(base, key, viaContsMail(env));
}

export function mailSoon(env: Env, waitUntil: (p: Promise<unknown>) => void) {
  waitUntil(sendMeetingMail(env).catch(e => console.error('Meeting emails not sent', e instanceof Error ? e.message : e)));
}

const BADGE_EVERY_MS = 60_000;
let lastBadgeRun = 0;
export function mailFromBadge(env: Env, waitUntil: (p: Promise<unknown>) => void, now = Date.now()) {
  if (now - lastBadgeRun < BADGE_EVERY_MS) return;
  lastBadgeRun = now;
  mailSoon(env, waitUntil);
}
