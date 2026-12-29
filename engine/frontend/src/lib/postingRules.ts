// What a person agrees to once, before their first chat message. Remembered on this device, per person.
export const POSTING_RULES =
  "Keep it for work. No threats, insults, sexual content, or private details that are not needed for the job. If a message breaks this, anyone can report it to the management.";

const key = (userId: number) => `conts.postingRules.${userId}`;

export async function agreedToPostingRules(
  userId: number,
  confirm: (opts: { title: string; message: string; confirmLabel: string; cancelLabel: string }) => Promise<boolean>,
): Promise<boolean> {
  try {
    if (localStorage.getItem(key(userId))) return true;
  } catch {
    // Storage blocked: ask again each time.
  }
  const ok = await confirm({ title: "Before you post", message: POSTING_RULES, confirmLabel: "I agree", cancelLabel: "Not now" });
  if (!ok) return false;
  try {
    localStorage.setItem(key(userId), "1");
  } catch {
    // Storage blocked: the message still goes.
  }
  return true;
}
