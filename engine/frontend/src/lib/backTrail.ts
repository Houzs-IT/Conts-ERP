// Back goes to where the page was opened from (chew, 19 Nov 2026: "finance 很多页面尤其是点 pv 那些时的返回"). The pages
// this tab visited are kept in order; Back walks it to the last page that is not this one and not a form passed through
// on the way (New, Edit, Copy, Print, Scan): saving a new voucher lands on the voucher, and Back from it returns to the
// list or ledger it was started from, not to the blank form. Opened with nothing behind it (a link, a fresh tab), Back
// falls to the page's own list as before. sessionStorage, per tab, same-origin paths only.
import { useEffect } from "react";
import { useLocation, useNavigationType } from "react-router-dom";

export const BACK_TRAIL_KEY = "conts.backTrail.v1";
const MAX = 40;

const read = (): string[] => {
  try {
    const raw = sessionStorage.getItem(BACK_TRAIL_KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.startsWith("/") && !x.startsWith("//")) : [];
  } catch {
    return [];
  }
};
const write = (trail: string[]) => {
  try { sessionStorage.setItem(BACK_TRAIL_KEY, JSON.stringify(trail.slice(-MAX))); } catch { /* storage blocked: Back falls to the list */ }
};
const pathOf = (p: string) => p.split("?")[0]!.split("#")[0]!.replace(/\/+$/, "");

/** A form passed through on the way, never a place to go back to. */
export function isPassThrough(p: string): boolean {
  const path = pathOf(p);
  const q = new URLSearchParams(p.includes("?") ? p.slice(p.indexOf("?") + 1) : "");
  return /\/(new|scan)$/.test(path) || /\/new\//.test(path) || q.has("edit") || q.has("copyFrom") || q.has("print");
}

/** Keep the trail: a new page is added; the same page with another query (a filter, a tab) replaces its own entry, and
 *  so does a page that only renamed its own address (`replaced`: a voucher opened by its id that then shows its number,
 *  /scm/payment-vouchers/<id> → /TC-HPV-…). Kept as two pages, Back from the number went to the id, not the list it was
 *  opened from, and finance's list lost its search (finance, 21 Dec 2026). */
export function recordVisit(trail: string[], here: string, replaced = false): string[] {
  const last = trail.at(-1);
  if (last === here) return trail;
  if (last != null && (replaced || pathOf(last) === pathOf(here))) return [...trail.slice(0, -1), here];
  return [...trail, here];
}

/** Where Back goes from `here`, and the trail cut back to it; null when nothing is behind this page. */
export function backFrom(trail: string[], here: string): { to: string; trail: string[] } | null {
  for (let i = trail.length - 1; i >= 0; i--) {
    const p = trail[i]!;
    if (pathOf(p) === pathOf(here) || isPassThrough(p)) continue;
    return { to: p, trail: trail.slice(0, i + 1) };
  }
  return null;
}

/* Finance is different (finance, 10 Dec 2026: "i want the back button to go back to its home page, not to the other
   last action page"): Back from a finance page opens that page's own list (keeping the list's filter if it was the page
   before), never another page. Two exceptions: an AP invoice opened from a payment voucher goes back to the voucher, and a
   voucher or journal entry opened from the bank reconciliation goes back to the reconciliation (finance, 22 Dec 2026). */
const FINANCE = /^\/scm\/(accounting|ai-usage|ap-invoices|bank-recon|chart-of-accounts|cleaning-pnl|credit-notes|daily-bank|debtors|department-spend|deposit-invoices|einvoice|finance-dashboard|finance|forecast|ledger-setup|limit-requests|maintenance-spend|merchant-recon|official-receipts|other-debtors|outstanding|party-ledger|payment-listing|payment-requests|payment-vouchers|petty-cash|receipts|reno-projects|rental-unit-costs|settlement-setup|staff-banks|staff-emails|unbilled-deliveries|unmatched-payments)(\/|$)/;
const financeHome = (p: string): string | null => FINANCE.exec(pathOf(p))?.[1] ?? null;
const isVoucher = (p: string) => /^\/scm\/payment-vouchers\/[^/]+$/.test(pathOf(p)) && !isPassThrough(p);
const isJournalEntry = (p: string) => pathOf(p) === '/scm/accounting' && /[?&]entry=/.test(p);

/** Where Back goes from `here`, with finance's rule applied; null sends the page to its own list. */
export function backTo(trail: string[], here: string): { to: string; trail: string[] } | null {
  const r = backFrom(trail, here);
  const home = financeHome(here);
  if (!home || !r) return r;
  if (pathOf(r.to) === `/scm/${home}`) return r;
  if (home === 'ap-invoices' && isVoucher(r.to)) return r;
  if (pathOf(r.to) === '/scm/bank-recon' && (isVoucher(here) || isJournalEntry(here))) return r;
  return null;
}

/** The page Back should open from `here` (cutting the trail to it), else null. */
export function takeBack(here: string): string | null {
  const r = backTo(read(), here);
  if (!r) return null;
  write(r.trail);
  return r.to;
}

/** Records every page this tab opens; mounted once, inside the router. */
export function BackTrailRecorder(): null {
  const loc = useLocation();
  const replaced = useNavigationType() === "REPLACE";
  const here = `${loc.pathname}${loc.search}`;
  useEffect(() => { write(recordVisit(read(), here, replaced)); }, [here]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}
