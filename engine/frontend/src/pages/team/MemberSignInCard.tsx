import { useState, type ReactNode } from "react";
import { Mail, ShieldOff } from "lucide-react";
import { Button } from "../../components/Button";
import type { TeamMember } from "../../types";
import { Eyebrow } from "./teamShared";
import { PROPERTY_OS_SIGN_IN, signsInThroughPropertyOs, useMemberSignIn } from "./useMemberSignIn";

function Row({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span className="min-w-[220px] flex-1 text-[11.5px] text-ink-muted">{text}</span>
      {children}
    </div>
  );
}

/** Sign-in help on the member's profile: a reset link, and two-step sign-in off when they lost their phone. */
export function MemberSignInCard({ member, onChanged }: { member: TeamMember; onChanged: () => void }) {
  const { sendReset, resetTwoStep } = useMemberSignIn(onChanged);
  const [busy, setBusy] = useState(false);
  async function run(step: (u: TeamMember) => Promise<void>) {
    setBusy(true);
    try {
      await step(member);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rounded-lg border border-border bg-surface shadow-stone">
      <div className="border-b border-border-subtle px-5 py-3">
        <Eyebrow>Sign-in</Eyebrow>
      </div>
      <div className="flex flex-col gap-3 p-5">
        {signsInThroughPropertyOs(member) ? (
          <Row text={PROPERTY_OS_SIGN_IN} />
        ) : (
          <Row text="Forgot their password? Email them a link to set a new one.">
            <Button variant="secondary" icon={<Mail size={14} />} disabled={busy} onClick={() => void run(sendReset)}>
              Send reset link
            </Button>
          </Row>
        )}
        {!!member.totp_enabled && (
          <Row text="Lost the phone with their authenticator app? Switch two-step sign-in off so they can get back in.">
            <Button variant="secondary" icon={<ShieldOff size={14} />} disabled={busy} onClick={() => void run(resetTwoStep)}>
              Reset two-step sign-in
            </Button>
          </Row>
        )}
      </div>
    </div>
  );
}
