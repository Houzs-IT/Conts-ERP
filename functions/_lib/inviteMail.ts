import { accountOrigin } from './door';

export type InviteAudience = 'staff' | 'owner';

/** When the newest invitation email to an account went out, or NULL when it did not: failed, waiting, or never sent.
 *  notification_log.sent_at is set only by a send that succeeded (notify.ts, and the scheduled retry). Each invitation
 *  carries a new temporary password, so only the newest one counts (walk W8-18, 26 Dec 2026: the row read "Sent" when
 *  the email had failed, because it took the date of the invitation itself). `userId` is the SQL for the account id. */
export const INVITE_SENT_SQL = (userId: string): string => `(SELECT n.sent_at FROM notification_log n
  WHERE n.entity_table = 'users' AND n.entity_id = ${userId} AND n.template = 'account.invited'
  ORDER BY n.queued_at DESC LIMIT 1)`;

const FONT = 'font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif';
// Email clients ignore the app's theme, so the email carries its own fixed colours (The Conts' ink and accent).
const C = { page: '#F5F5F3', card: '#FFFFFF', line: '#E6E6E1', ink: '#1F1F1C', muted: '#5F5F5A', accent: '#2F5D50' };

export function escapeHtml(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function shell(title: string, introHtml: string, body: string, footer: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head><body style="margin:0;padding:0;background:${C.page}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};${FONT}"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;background:${C.card};border:1px solid ${C.line};border-radius:12px;${FONT}">
<tr><td style="padding:20px 20px 8px 20px"><h2 style="margin:0;font-size:19px;color:${C.ink}">${escapeHtml(title)}</h2><p style="margin:6px 0 0 0;font-size:14px;color:${C.muted}">${introHtml}</p></td></tr>
${body}
<tr><td style="padding:16px 20px;border-top:1px solid ${C.line};font-size:12px;color:${C.muted}">${footer}</td></tr>
</table></td></tr></table></body></html>`;
}

export interface InviteEmailInputs {
  subject: string;
  opening: string;
  email: string;
  temporaryPassword: string;
  signInUrl: string;
  audience: InviteAudience;
}

const BUTTON_LABEL: Record<InviteAudience, string> = { staff: 'Sign in to Conts ERP', owner: 'Open the owner portal' };
const FIRST_SIGN_IN_NOTE = 'The temporary password works for 7 days, and you will be asked to choose a new password when you first sign in. If you have more than one invitation, use the newest email: its temporary password is the one that works.';
const FOOTER = 'You got this because someone at The Conts gave you an account. If you were not expecting it, ignore this email.';

// Staging invites open staging; on the live addresses the role decides (door.ts accountOrigin).
export function signInUrlFor(request: Request, audience: InviteAudience): string {
  return `${accountOrigin(request, audience === 'owner' ? 'owner' : 'staff')}/`;
}

export function buildInviteEmail(invite: InviteEmailInputs): { subject: string; body: string; html: string } {
  const body = [
    invite.opening, '',
    `Email: ${invite.email}`, `Temporary password: ${invite.temporaryPassword}`, '',
    `Sign in at ${invite.signInUrl}`, '',
    FIRST_SIGN_IN_NOTE,
  ].join('\n');
  const href = escapeHtml(invite.signInUrl);
  const host = escapeHtml(new URL(invite.signInUrl).host);
  const label = (text: string) => `<div style="font-size:12px;color:${C.muted}">${text}</div>`;
  const details = `<tr><td style="padding:12px 20px 20px 20px;font-size:14px;color:${C.ink}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page};border-radius:8px"><tr><td style="padding:12px 14px">
${label('Email')}<div style="margin:0 0 8px 0;word-break:break-all">${escapeHtml(invite.email)}</div>
${label('Temporary password')}<div style="font-family:Consolas,Menlo,monospace;font-size:15px;letter-spacing:0.5px">${escapeHtml(invite.temporaryPassword)}</div>
</td></tr></table>
<a href="${href}" style="display:block;margin:16px 0 0 0;padding:12px 16px;background:${C.accent};color:${C.card};border-radius:8px;text-align:center;font-weight:600;text-decoration:none">${BUTTON_LABEL[invite.audience]}</a>
<p style="margin:8px 0 0 0;font-size:13px;color:${C.muted}">Or open <a href="${href}" style="color:${C.accent}">${host}</a></p>
<p style="margin:14px 0 0 0">${FIRST_SIGN_IN_NOTE}</p>
</td></tr>`;
  return { subject: invite.subject, body, html: shell(invite.subject, escapeHtml(invite.opening), details, FOOTER) };
}
