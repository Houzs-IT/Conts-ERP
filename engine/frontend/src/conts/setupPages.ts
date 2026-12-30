// Conts only: the setup pages a server refusal sends finance to, each under the one name every screen calls it
// (walk W5-17, W5-37, W6-7: "has no series letter yet - set one on the Voucher numbering card (Reconciliation setup)"
// named a page that was in no menu, by three names, with no link). A refusal whose code is listed here shows
// "Set it now", opening its page; setupPages.test.ts holds every server refusal that names a page to this list.
import type { NotifyOpts } from "../vendor/scm/components/NotifyDialog";
import { userErrorText } from "../lib/error-sentences";

export type SetupPage = { name: string; to: string };

/** Each bank's voucher letter, the default bank, the bank statements and the card reports (FINANCE > Setup). */
export const BANK_AND_VOUCHER_NUMBERING: SetupPage = { name: "Bank and voucher numbering", to: "/scm/settlement-setup" };

/** The server's refusal codes a setup page clears, and that page. */
export const SETUP_PAGE_OF_REFUSAL: ReadonlyMap<string, SetupPage> = new Map([
  ["bank_letter_missing", BANK_AND_VOUCHER_NUMBERING],
]);

/** The setup page that clears this refusal, from the code in the server's answer (authedFetch keeps it on the
 *  error's body); null for any other failure. */
export function setupPageOf(err: unknown): SetupPage | null {
  const body = (err as { body?: unknown } | null)?.body;
  if (typeof body !== "string") return null;
  try {
    const code = (JSON.parse(body) as { error?: unknown } | null)?.error;
    return typeof code === "string" ? SETUP_PAGE_OF_REFUSAL.get(code) ?? null : null;
  } catch {
    return null;
  }
}

/** A refused action's notice: the server's sentence and, when a setup page clears the refusal, "Set it now". */
export function failureNotice(title: string, err: unknown): NotifyOpts {
  const page = setupPageOf(err);
  return {
    title,
    body: userErrorText(err, "This was not saved. Refresh to check, then try again."),
    tone: "error",
    ...(page ? { link: { label: "Set it now", to: page.to } } : {}),
  };
}
