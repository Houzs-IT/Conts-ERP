// Every server refusal that names a setup page renders with a link to it (owner, 26 Dec 2026; walk W5-17, W5-37,
// W6-7: "has no series letter yet - set one on the Voucher numbering card (Reconciliation setup)" named a page that
// was in no menu, by three names, with no link). The server's sentence names the page; the code beside it is what the
// screens read (setupPages.ts), so a sentence naming a page with a code missing here fails below.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { stripComments } from "../auth/sourceScan.testutil";
import { isKnownStaffLocation } from "../routing/routeManifest";
import { isFinanceScreen } from "./financeScreens";
import { BANK_AND_VOUCHER_NUMBERING, SETUP_PAGE_OF_REFUSAL, failureNotice, setupPageOf } from "./setupPages";

const BACKEND_SRC = resolve(__dirname, "../../../backend/src");
const sourceFiles = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return sourceFiles(path);
  return name.endsWith(".ts") && !name.endsWith(".test.ts") ? [path] : [];
});
const backend = sourceFiles(BACKEND_SRC).map((path) => ({ path, text: stripComments(readFileSync(path, "utf8")) }));

/** An error as authedFetch throws it: the sentence, the status and the raw answer. */
const refused = (status: number, body: Record<string, unknown>) =>
  Object.assign(new Error(String(body.message ?? "Refused.")), { status, body: JSON.stringify(body) });

describe("refusals that name a setup page", () => {
  const pages = [...new Set(SETUP_PAGE_OF_REFUSAL.values())];

  it("each carries a code the screens link to that page", () => {
    const seen: string[] = [];
    for (const { path, text } of backend) {
      for (const page of pages) {
        for (let at = text.indexOf(page.name); at >= 0; at = text.indexOf(page.name, at + 1)) {
          // The refusal's code is written beside its sentence: the last quoted error or status before the name.
          const codes = [...text.slice(Math.max(0, at - 400), at).matchAll(/\b(?:error|status)\s*:\s*['"]([a-z_]+)['"]/g)];
          const code = codes.at(-1)?.[1];
          expect(code, `${path}: "${page.name}" with no refusal code before it`).toBeTruthy();
          expect(SETUP_PAGE_OF_REFUSAL.get(code ?? "")?.name, `${path}: ${code ?? ""} names ${page.name}`).toBe(page.name);
          seen.push(`${code ?? ""}@${path}`);
        }
      }
    }
    // Post now, Check, and Confirm received (which bank reconciliation's confirm goes through as well).
    expect(seen.length).toBeGreaterThanOrEqual(3);
  });

  it("no longer send anyone to the old names", () => {
    for (const { path, text } of backend) {
      expect(text, path).not.toMatch(/Voucher numbering card|Reconciliation setup|Recon setup/);
    }
  });

  it("open a page the app has, kept on the Finance canvas", () => {
    for (const page of pages) {
      expect(isKnownStaffLocation(page.to), page.to).toBe(true);
      expect(isFinanceScreen(page.to), page.to).toBe(true);
    }
  });
});

describe("failureNotice", () => {
  it("a refusal a setup page clears says why and offers Set it now, opening that page", () => {
    const err = refused(409, { error: "bank_letter_missing", message: "310-0010 has no voucher letter yet, so nothing was posted. Set its letter on Bank and voucher numbering, then post again." });
    expect(setupPageOf(err)).toBe(BANK_AND_VOUCHER_NUMBERING);
    expect(failureNotice("Post now failed", err)).toEqual({
      title: "Post now failed",
      body: "310-0010 has no voucher letter yet, so nothing was posted. Set its letter on Bank and voucher numbering, then post again.",
      tone: "error",
      link: { label: "Set it now", to: "/scm/settlement-setup" },
    });
  });

  it("any other failure is only its sentence", () => {
    for (const err of [
      refused(409, { error: "not_draft", message: "Only a draft can be checked." }),
      Object.assign(new Error("The system hit a problem."), { status: 500, body: "<html>bad gateway</html>" }),
      new Error("Your session has expired - please sign in again."),
    ]) {
      expect(setupPageOf(err)).toBeNull();
      expect(failureNotice("Check failed", err)).toEqual({ title: "Check failed", body: err.message, tone: "error" });
    }
    expect(failureNotice("Check failed", "boom")).toEqual({ title: "Check failed", body: "This was not saved. Refresh to check, then try again.", tone: "error" });
  });
});
