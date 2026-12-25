import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";
import type { TeamMember } from "../../types";

const { post, success, error, confirm } = vi.hoisted(() => ({ post: vi.fn(), success: vi.fn(), error: vi.fn(), confirm: vi.fn() }));
vi.mock("../../api/client", () => ({ api: { post } }));
vi.mock("../../hooks/useToast", () => ({ useToast: () => ({ success, error }) }));
vi.mock("../../hooks/useDialog", () => ({ useDialog: () => ({ confirm }) }));

import { MemberSignInCard } from "./MemberSignInCard";
import { useMemberSignIn } from "./useMemberSignIn";

const member = (over: Partial<TeamMember>) => ({ id: 7, email: "lee@example.test", name: "Lee", status: "active", totp_enabled: 0, sso_source: null, ...over }) as TeamMember;
const show = (over: Partial<TeamMember>, onChanged = vi.fn()) => {
  render(<MemberSignInCard member={member(over)} onChanged={onChanged} />);
  return onChanged;
};

beforeEach(() => {
  [post, success, error, confirm].forEach((f) => f.mockReset());
  confirm.mockResolvedValue(true);
});

test("a reset link goes out after the question, and a mail that did not go is said", async () => {
  post.mockResolvedValue({ email_sent: false, email_status: "no provider" });
  show({});
  fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith("/api/users/7/reset-password"));
  await waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining("Email not sent (no provider)")));
});

test("two-step sign-in can be reset only when it is on", async () => {
  post.mockResolvedValue({ ok: true });
  const changed = show({ totp_enabled: 1 });
  fireEvent.click(screen.getByRole("button", { name: "Reset two-step sign-in" }));
  await waitFor(() => expect(post).toHaveBeenCalledWith("/api/users/7/totp/disable"));
  await waitFor(() => expect(changed).toHaveBeenCalled());
});

test("nothing is sent when the question is answered no, and no reset is offered when two-step is off", async () => {
  confirm.mockResolvedValue(false);
  show({});
  expect(screen.queryByRole("button", { name: "Reset two-step sign-in" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Send reset link" }));
  await waitFor(() => expect(confirm).toHaveBeenCalled());
  expect(post).not.toHaveBeenCalled();
});

test("an invitation whose email did not go is said, and its link is copied to pass on", async () => {
  const writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  post.mockResolvedValue({ email_sent: false, email_status: "skipped", invite_url: "https://x.test/invite/abc" });
  function Resend() {
    const { resendInvite } = useMemberSignIn(() => {});
    return <button onClick={() => void resendInvite(member({ status: "invited" }))}>go</button>;
  }
  render(<Resend />);
  fireEvent.click(screen.getByRole("button", { name: "go" }));
  await waitFor(() => expect(error).toHaveBeenCalledWith("Email not sent (skipped). The invite link is copied: send it to them yourself."));
  expect(writeText).toHaveBeenCalledWith("https://x.test/invite/abc");
  expect(success).not.toHaveBeenCalled();
});

test("an account that signs in through Property OS is sent there instead of offered a link", () => {
  show({ sso_source: "conts" });
  expect(screen.queryByRole("button", { name: "Send reset link" })).toBeNull();
  expect(screen.getByText(/Reset their password there, under Users and roles/)).toBeTruthy();
});
