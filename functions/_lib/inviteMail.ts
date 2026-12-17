import { C, escapeHtml, shell } from './mcpProactive';

export type InviteAudience = 'staff' | 'owner';

export interface InviteEmailInputs {
  subject: string;
  opening: string;
  email: string;
  temporaryPassword: string;
  signInUrl: string;
  audience: InviteAudience;
}

const STAFF_DOOR_ORIGIN = /^(https?:\/\/)(erp|ops)\./i;
const BUTTON_LABEL: Record<InviteAudience, string> = { staff: 'Sign in to Conts ERP', owner: 'Open the owner portal' };
const FIRST_SIGN_IN_NOTE = 'You will be asked to choose a new password when you first sign in.';
const FOOTER = 'You got this because someone at The Conts gave you an account. If you were not expecting it, ignore this email.';

// The address the inviter used, so staging invites open staging. The staff door refuses owners (door.ts), so an
// owner's link moves from erp./ops. to owner.
export function signInUrlFor(request: Request, audience: InviteAudience): string {
  const origin = new URL(request.url).origin;
  return `${audience === 'owner' ? origin.replace(STAFF_DOOR_ORIGIN, '$1owner.') : origin}/`;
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
