import { type Env, json, fail } from './db';
import type { Session } from './auth';
import { hubFor, askHub, reporterFields, auditSent, type Hub } from './itHub';

/**
 * Request account removal. The request is an IT request in the Houzs IT Hub, filed as the signed-in person; one
 * open at a time. Nothing here deletes, disables or signs out anything.
 */
export const REMOVAL_TITLE = 'Account removal request';
const OPEN = 'open,in_progress,on_hold,testing,waiting_reporter';

type Open = { sentAt: string | null; refusal: null } | { sentAt: null; refusal: Response };

async function openSince(hub: Hub): Promise<Open> {
  const a = await askHub<{ tickets: { title: string; created_at: string }[] }>(hub, `/tickets?status=${OPEN}`);
  if (a.refusal) return { sentAt: null, refusal: a.refusal };
  return { sentAt: a.data.tickets.find(t => t.title === REMOVAL_TITLE)?.created_at ?? null, refusal: null };
}

/** GET /api/account/removal-request */
export async function accountRemovalStatus(env: Env, session: Session): Promise<Response> {
  const { hub, refusal } = hubFor(env, session);
  if (!hub) return refusal;
  const open = await openSince(hub);
  return open.refusal ?? json({ sentAt: open.sentAt });
}

/** POST /api/account/removal-request. Takes nothing from the request body. */
export async function fileAccountRemoval(env: Env, session: Session, request: Request): Promise<Response> {
  if (session.role === 'owner') return fail('FORBIDDEN', 'This is for staff accounts. Email it@houzscentury.com.', 403);
  const { hub, refusal } = hubFor(env, session);
  if (!hub) return refusal;
  const open = await openSince(hub);
  if (open.refusal) return open.refusal;
  if (open.sentAt) return json({ sentAt: open.sentAt });

  const out = new FormData();
  out.set('title', REMOVAL_TITLE);
  out.set('description', `${session.fullName || session.email} (${session.email}) asks for their Conts ERP account and data to be removed. Please answer within 30 days. Nothing has been deleted or switched off.`);
  out.set('type', 'development');
  out.set('priority', 'medium');
  reporterFields(session, request, out);
  const sent = await askHub<{ code: string; created_at: string }>(hub, '/tickets', { method: 'POST', body: out });
  if (sent.refusal) return sent.refusal;
  await auditSent(env, session, 'account.removal_requested', sent.data.code);
  return json({ sentAt: sent.data.created_at || new Date().toISOString() }, 201);
}
