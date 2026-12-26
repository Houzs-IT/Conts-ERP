import { api } from "../../api/client";
import { copyInviteLink } from "../../lib/invitations";
import { useDialog } from "../../hooks/useDialog";
import { useToast } from "../../hooks/useToast";
import type { TeamMember } from "../../types";

/** An account made by, or signed on through, Property OS has no password in the supply chain (backend conts/sso-account.ts). */
export const signsInThroughPropertyOs = (member: { sso_source?: string | null }) => member.sso_source === "conts";

export const PROPERTY_OS_SIGN_IN = "They sign in through Property OS. Reset their password there, under Users and roles.";

/** What an admin can do about another person's sign-in: the same steps on every Team screen. */
export function useMemberSignIn(onChanged: () => void) {
  const dialog = useDialog();
  const toast = useToast();

  /** Emails the invitation again. When the email did not go, the link is copied so the admin can pass it on. */
  async function resendInvite(u: TeamMember) {
    try {
      const res = await api.post<{ invite_url?: string; email_sent?: boolean; email_status?: string }>(`/api/users/${u.id}/resend-invite`, {});
      if (res.email_sent) return toast.success(`Invitation emailed to ${u.email}`);
      const why = `Email not sent (${res.email_status || "check Settings, Email"}).`;
      if (!res.invite_url) return toast.error(why);
      if (await copyInviteLink(res.invite_url)) return toast.error(`${why} The invite link is copied: send it to them yourself.`);
      await dialog.prompt({ title: "Invite link", message: `${why} Copy this link and send it to them yourself.`, defaultValue: res.invite_url });
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Could not resend the invitation");
    }
  }

  async function sendReset(u: TeamMember) {
    if (
      !(await dialog.confirm(
        `Send a password reset link to ${u.email}?\n\nNothing changes until they click it — their current password and any active sessions keep working. The link expires in 1 hour.`,
      ))
    )
      return;
    try {
      const res = await api.post<{ email_sent?: boolean; email_status?: string }>(`/api/users/${u.id}/reset-password`);
      if (res.email_sent) toast.success(`Reset link emailed to ${u.email} — expires in 1 hour`);
      else toast.error(`Email not sent (${res.email_status || "check Settings, Email"}) — nothing was changed on the account`);
    } catch (e) {
      toast.error(e instanceof Error && e.message ? e.message : "Failed to send reset");
    }
  }

  // For a lost authenticator: two-step sign-in goes off and they sign in with the password alone.
  async function resetTwoStep(u: TeamMember) {
    if (
      !(await dialog.confirm(
        `Reset two-step sign-in for ${u.email}?\n\nUse this when they lost their phone. Their authenticator code and backup codes stop working, and they sign in with their password alone until they set it up again.`,
      ))
    )
      return;
    try {
      await api.post(`/api/users/${u.id}/totp/disable`);
      toast.success(`Two-step sign-in is off for ${u.email}.`);
      onChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not reset two-step sign-in. Try again.");
    }
  }

  return { resendInvite, sendReset, resetTwoStep };
}
